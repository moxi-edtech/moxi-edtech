-- Migration: paginação P1 da observabilidade (Super Admin — escolas)
-- OBS-09: a referência temporal era statement_timestamp() em cada chamada, pelo que
-- janelas relativas (p_days) deslizavam entre páginas: itens podiam ser saltados e
-- o estado (active/inactive/never_observed) mudava entre páginas.
-- Correcção: parâmetro p_as_of (devolvido em 'as_of' pela primeira página). Páginas com
-- cursor exigem p_as_of. Não altera dados, RLS nem o conteúdo das migrações anteriores.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DROP FUNCTION IF EXISTS public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date);
DROP FUNCTION IF EXISTS klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date);

CREATE OR REPLACE FUNCTION klasse_super_admin_private.school_observability_v1(
  p_escola_id uuid,
  p_section text,
  p_days integer DEFAULT 1,
  p_limit integer DEFAULT 50,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id text DEFAULT NULL,
  p_from_date date DEFAULT NULL,
  p_to_date date DEFAULT NULL,
  p_as_of timestamptz DEFAULT NULL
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
  v_now timestamptz := least(coalesce(p_as_of, statement_timestamp()), statement_timestamp());
  v_tz constant text := 'Africa/Luanda';
  v_today date := (statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
  v_since timestamptz;
  v_until timestamptz;
  v_history_since timestamptz;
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
  -- Paginação: páginas seguintes têm de reutilizar a referência temporal da primeira
  -- página (campo as_of). Sem ela, a janela recalcula-se e o conjunto muda entre páginas.
  IF (p_cursor_at IS NOT NULL OR p_cursor_id IS NOT NULL) AND p_as_of IS NULL THEN
    RAISE EXCEPTION 'as_of_required_for_cursor' USING ERRCODE = '22023';
  END IF;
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
    IF p_to_date <= p_from_date OR (p_to_date - p_from_date) > 31
       OR p_from_date > v_today OR p_to_date > v_today + 1 THEN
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
  v_history_since := v_since - interval '30 days';
  v_period := jsonb_build_object(
    'mode', v_mode,
    'from', v_since,
    'to', v_until,
    'timezone', v_tz,
    'days', CASE WHEN v_mode = 'rolling' THEN p_days END
  );

  IF (p_cursor_at IS NULL) <> (p_cursor_id IS NULL) THEN
    RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
  END IF;

  IF v_section IN ('summary','presence','modules') THEN
    IF p_cursor_at IS NOT NULL OR p_cursor_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END IF;
  ELSIF v_section = 'activity' AND p_cursor_id IS NOT NULL THEN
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
  ELSIF v_section = 'users' AND p_cursor_id IS NOT NULL THEN
    IF lower(p_cursor_id) = 'system' THEN
      v_users_cursor := 'system';
    ELSIF p_cursor_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_users_cursor := (p_cursor_id::uuid)::text;
    ELSE
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END IF;
  ELSIF v_section = 'adoption' AND p_cursor_id IS NOT NULL THEN
    BEGIN
      v_adoption_cursor := p_cursor_id::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'INVALID_OBSERVABILITY_CURSOR' USING ERRCODE = '22023';
    END;
  ELSIF v_section = 'errors' AND p_cursor_id IS NOT NULL THEN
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
    WITH base AS (
      SELECT u.user_id, u.last_seen_at, p.nome, p.role::text AS role
      FROM klasse_presence_private.user_presence u
      JOIN public.profiles p ON p.user_id = u.user_id AND p.deleted_at IS NULL
      WHERE u.last_seen_at BETWEEN v_now - interval '5 minutes' AND v_now
        AND coalesce(p.current_escola_id, p.escola_id) = p_escola_id
    ), page AS (
      SELECT * FROM base ORDER BY last_seen_at DESC, user_id LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now,
      'window_seconds', 300,
      'items', coalesce((SELECT jsonb_agg(to_jsonb(pg) ORDER BY pg.last_seen_at DESC, pg.user_id) FROM page pg), '[]'::jsonb),
      'count', (SELECT count(*)::int FROM page),
      'total_count', (SELECT count(*)::int FROM base),
      'has_more', (SELECT count(*)::int FROM base) > (SELECT count(*)::int FROM page)
    )
    INTO v_result;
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
      SELECT e.actor_id, upper(e.event_type) AS event_type,
             count(*)::int AS n, max(e.occurred_at) AS last_at,
             least(sum(
               CASE WHEN coalesce(e.payload->>'inserted_count','') ~ '^[0-9]{1,9}$' THEN (e.payload->>'inserted_count')::bigint ELSE 0 END
               + CASE WHEN coalesce(e.payload->>'updated_count','') ~ '^[0-9]{1,9}$' THEN (e.payload->>'updated_count')::bigint ELSE 0 END
               + CASE WHEN coalesce(e.payload->>'success_count','') ~ '^[0-9]{1,9}$' THEN (e.payload->>'success_count')::bigint ELSE 0 END
             ), 2147483647)::int AS records,
             count(*) FILTER (
               WHERE e.payload ? 'inserted_count' OR e.payload ? 'updated_count' OR e.payload ? 'success_count'
             )::int AS record_signals
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.occurred_at >= v_since AND e.occurred_at < v_until
      GROUP BY e.actor_id, upper(e.event_type)
    ), ev_actor AS (
      SELECT ev.actor_id,
             coalesce(ev.actor_id::text, 'system') AS actor_key,
             least(sum(ev.n), 2147483647)::int AS event_count,
             max(ev.last_at) AS last_event_at,
             jsonb_object_agg(ev.event_type, ev.n) AS event_types,
             CASE WHEN sum(ev.record_signals) > 0 THEN least(sum(ev.records), 2147483647)::int END AS record_count
      FROM ev
      GROUP BY ev.actor_id
    ), canon_ops AS (
      SELECT coalesce(al.actor_id, al.user_id) AS actor_id,
             upper(coalesce(al.action, al.acao, '')) AS operation,
             al.created_at,
             coalesce(al.details, al.meta, '{}'::jsonb) AS details
      FROM public.audit_logs al
      WHERE al.escola_id = p_escola_id
        AND al.created_at >= v_since AND al.created_at < v_until
        AND coalesce(al.actor_id, al.user_id) IS NOT NULL
        AND (
          upper(coalesce(al.action, al.acao, '')) IN (
            'PAGAMENTO_REGISTRADO','PAGAMENTO_CONCILIADO','RECIBO_EMITIDO','VENDA_AVULSA_REGISTRADA',
            'FECHO_DECLARADO','FECHO_CAIXA_ABERTO','FECHO_CAIXA_FECHADO','FECHO_CAIXA_APROVADO','FECHO_CAIXA_REPROVADO',
            'ESTORNO_REGISTRADO','ESTORNO_APROVADO','ESTORNO_REJEITADO',
            'NOTA_LANCADA_BATCH','PAUTA_FECHADA','FREQUENCIA_FECHADA','FREQUENCIA_LANCADA_BATCH','FREQUENCIA_UPSERT_BATCH',
            'AVALIACAO_CRIADA','AVALIACAO_EDITADA','DOCUMENTO_EMITIDO',
            'CANDIDATURA_CRIADA','TURMAS_GERADAS_FROM_CURRICULO',
            'MATRICULA_MASSA','MATRICULA_MASSA_TURMA','MATRICULA_STATUS_ATUALIZADO','MATRICULA_TRANSFERIDA',
            'ADMISSAO_CONVERTIDA_MATRICULA','ADMISSION_RESERVED_48H'
          )
          OR upper(coalesce(al.action, al.acao, '')) LIKE 'MATRICULA_%'
          OR upper(coalesce(al.action, al.acao, '')) LIKE 'ADMISSAO_%'
          OR upper(coalesce(al.action, al.acao, '')) LIKE 'FECHO_CAIXA_%'
        )
    ), ops AS (
      SELECT actor_id, operation,
             count(*)::int AS n,
             max(created_at) AS last_at,
             least(sum(
               CASE WHEN coalesce(details->>'inserted_count','') ~ '^[0-9]{1,9}$' THEN (details->>'inserted_count')::bigint ELSE 0 END
               + CASE WHEN coalesce(details->>'updated_count','') ~ '^[0-9]{1,9}$' THEN (details->>'updated_count')::bigint ELSE 0 END
               + CASE WHEN coalesce(details->>'success_count','') ~ '^[0-9]{1,9}$' THEN (details->>'success_count')::bigint ELSE 0 END
             ), 2147483647)::int AS declared_records,
             count(*) FILTER (
               WHERE details ? 'inserted_count' OR details ? 'updated_count' OR details ? 'success_count'
             )::int AS record_signals
      FROM canon_ops
      GROUP BY actor_id, operation
    ), ops_actor AS (
      SELECT ops.actor_id,
             least(sum(ops.n), 2147483647)::int AS operation_count,
             max(ops.last_at) AS last_op_at,
             jsonb_object_agg(ops.operation, ops.n) AS operations,
             CASE WHEN sum(ops.record_signals) > 0 THEN least(sum(ops.declared_records), 2147483647)::int END AS record_count
      FROM ops
      GROUP BY ops.actor_id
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
      SELECT coalesce(e.actor_id, o.actor_id, a.actor_id) AS actor_id,
             coalesce(e.actor_key, o.actor_id::text, a.actor_id::text, 'system') AS actor_key,
             coalesce(e.event_count, 0) AS event_count,
             coalesce(e.event_types, '{}'::jsonb) AS event_types,
             coalesce(o.record_count, e.record_count) AS record_count,
             coalesce(o.operation_count, 0) AS operation_count,
             coalesce(o.operations, '{}'::jsonb) AS operations,
             greatest(coalesce(e.last_event_at, '-infinity'::timestamptz),
                      coalesce(o.last_op_at, '-infinity'::timestamptz)) AS last_op_at,
             coalesce(a.logins, 0) AS logins,
             coalesce(a.page_views, 0) AS page_views,
             coalesce(a.last_access_at, '-infinity'::timestamptz) AS last_access_at
      FROM ev_actor e
      FULL OUTER JOIN ops_actor o ON o.actor_id = e.actor_id
      FULL OUTER JOIN ac a ON a.actor_id = coalesce(e.actor_id, o.actor_id)
    ), enriched AS (
      SELECT ar.actor_id, ar.actor_key,
             CASE WHEN ar.actor_id IS NULL THEN 'automatic'
                  WHEN p.user_id IS NULL THEN 'unknown'
                  ELSE 'user' END AS actor_kind,
             coalesce(nullif(btrim(p.nome), ''),
                      CASE WHEN ar.actor_id IS NULL THEN 'Sistema' ELSE 'Utilizador não identificado' END) AS name,
             coalesce(p.role::text, lr.actor_role) AS role,
             ar.event_count, ar.event_types, ar.record_count,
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
      SELECT actor_id, actor_key, actor_kind, name, role,
             event_count, event_types, record_count,
             operation_count, operations, logins, page_views, last_activity_at
      FROM shown
    )
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
      'source', 'admin_activity_events+audit_logs',
      'provenance', jsonb_build_object(
        'event_count', 'admin_activity_events: eventos do feed curado (podem ser deduplicados)',
        'operation_count', 'audit_logs: acções de negócio canónicas no período',
        'record_count', 'audit_logs: soma de inserted_count/updated_count/success_count declarados nas acções canónicas; fallback eventos do feed; null quando nenhuma fonte declara contagem',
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
        'persisted_statuses', jsonb_build_array(404),
        'uncovered', '403, 5xx, timeouts, falhas de RPC, notificações e erros de secretaria, pedagogia e financeiro não são persistidos por esta fonte; ausência de registos não prova ausência de erros.',
        'domains', jsonb_build_object(
          'professor', 'http_404_partial',
          'secretaria', 'not_instrumented',
          'pedagogia', 'not_instrumented',
          'financeiro', 'not_instrumented',
          'rpcs', 'not_instrumented',
          'notifications', 'not_instrumented'
        )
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
      SELECT upper(e.event_type) AS event_type, e.event_family, e.actor_id, e.occurred_at,
             nullif(btrim(e.payload->>'turma_id'), '') AS turma_id,
             CASE
               WHEN upper(e.event_type) IN ('FREQUENCIA_UPSERT_BATCH','FREQUENCIA_LANCADA_BATCH','FREQUENCIA_FECHADA') THEN 'frequencias'
               WHEN upper(e.event_type) IN ('NOTA_LANCADA_BATCH','PAUTA_FECHADA','AVALIACAO_CRIADA','AVALIACAO_EDITADA') THEN 'notas'
               WHEN e.event_family = 'financeiro' THEN 'pagamentos'
               WHEN e.event_family = 'secretaria' THEN 'matriculas'
               WHEN e.event_family = 'documentos' THEN 'documentos'
               ELSE 'outros'
             END AS module
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.occurred_at >= v_since AND e.occurred_at < v_until
    ), ev_agg AS (
      SELECT c.module,
             count(*)::int AS events,
             count(DISTINCT c.actor_id)::int AS actors,
             max(c.occurred_at) AS last_at
      FROM curated c
      GROUP BY c.module
    ), canon AS (
      SELECT upper(coalesce(al.action, al.acao, '')) AS action,
             coalesce(al.actor_id, al.user_id) AS actor_id,
             al.created_at,
             coalesce(al.details, al.meta, '{}'::jsonb) AS details
      FROM public.audit_logs al
      WHERE al.escola_id = p_escola_id
        AND al.created_at >= v_since AND al.created_at < v_until
    ), notas_ops AS (
      SELECT count(*) FILTER (WHERE action IN ('NOTA_LANCADA_BATCH','PAUTA_FECHADA'))::int AS operations,
             CASE WHEN count(*) FILTER (WHERE details ? 'inserted_count') > 0 THEN
               least(sum(CASE WHEN coalesce(details->>'inserted_count','') ~ '^[0-9]{1,9}$' THEN (details->>'inserted_count')::bigint ELSE 0 END), 2147483647)::int
             END AS records_created,
             CASE WHEN count(*) FILTER (WHERE details ? 'updated_count') > 0 THEN
               least(sum(CASE WHEN coalesce(details->>'updated_count','') ~ '^[0-9]{1,9}$' THEN (details->>'updated_count')::bigint ELSE 0 END), 2147483647)::int
             END AS records_updated,
             max(created_at) AS last_at
      FROM canon
      WHERE action IN ('NOTA_LANCADA_BATCH','PAUTA_FECHADA')
    ), freq_ops AS (
      SELECT count(*) FILTER (WHERE action IN ('FREQUENCIA_UPSERT_BATCH','FREQUENCIA_LANCADA_BATCH','FREQUENCIA_FECHADA'))::int AS operations,
             CASE WHEN count(*) FILTER (WHERE details ? 'inserted_count') > 0 THEN
               least(sum(CASE WHEN coalesce(details->>'inserted_count','') ~ '^[0-9]{1,9}$' THEN (details->>'inserted_count')::bigint ELSE 0 END), 2147483647)::int
             END AS records_created,
             CASE WHEN count(*) FILTER (WHERE details ? 'updated_count') > 0 THEN
               least(sum(CASE WHEN coalesce(details->>'updated_count','') ~ '^[0-9]{1,9}$' THEN (details->>'updated_count')::bigint ELSE 0 END), 2147483647)::int
             END AS records_updated,
             max(created_at) AS last_at
      FROM canon
      WHERE action IN ('FREQUENCIA_UPSERT_BATCH','FREQUENCIA_LANCADA_BATCH','FREQUENCIA_FECHADA')
    ), pag AS (
      SELECT count(*)::int AS operations,
             count(DISTINCT m.aluno_id)::int AS entities,
             max(p.created_at) AS last_at
      FROM public.pagamentos p
      LEFT JOIN public.mensalidades m ON m.id = p.mensalidade_id AND m.escola_id = p_escola_id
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
      SELECT td.turma_id::text AS entity_id, n.updated_at AS last_at
      FROM public.notas n
      JOIN public.avaliacoes a ON a.id = n.avaliacao_id
      JOIN public.turma_disciplinas_professores td ON td.id = a.turma_disciplina_id AND td.escola_id = p_escola_id
      WHERE n.escola_id = p_escola_id
        AND ((n.created_at >= v_since AND n.created_at < v_until)
             OR (n.updated_at >= v_since AND n.updated_at < v_until))
    ), notas_entities AS (
      SELECT count(DISTINCT entity_id)::int AS n
      FROM (
        SELECT nullif(btrim(details->>'turma_id'), '') AS entity_id
        FROM canon
        WHERE action IN ('NOTA_LANCADA_BATCH','PAUTA_FECHADA')
        UNION
        SELECT turma_id FROM curated WHERE module = 'notas'
        UNION
        SELECT entity_id FROM notas_fact
      ) x
      WHERE entity_id IS NOT NULL
    ), notas_actors AS (
      SELECT count(*)::int AS n
      FROM (
        SELECT actor_id FROM canon
        WHERE action IN ('NOTA_LANCADA_BATCH','PAUTA_FECHADA') AND actor_id IS NOT NULL
        UNION
        SELECT actor_id FROM curated WHERE module = 'notas' AND actor_id IS NOT NULL
      ) x
    ), freq_entities AS (
      SELECT count(DISTINCT entity_id)::int AS n
      FROM (
        SELECT nullif(btrim(details->>'turma_id'), '') AS entity_id
        FROM canon
        WHERE action IN ('FREQUENCIA_UPSERT_BATCH','FREQUENCIA_LANCADA_BATCH','FREQUENCIA_FECHADA')
        UNION
        SELECT turma_id FROM curated WHERE module = 'frequencias'
      ) x
      WHERE entity_id IS NOT NULL
    ), freq_actors AS (
      SELECT count(*)::int AS n
      FROM (
        SELECT actor_id FROM canon
        WHERE action IN ('FREQUENCIA_UPSERT_BATCH','FREQUENCIA_LANCADA_BATCH','FREQUENCIA_FECHADA') AND actor_id IS NOT NULL
        UNION
        SELECT actor_id FROM curated WHERE module = 'frequencias' AND actor_id IS NOT NULL
      ) x
    ), rows AS (
      SELECT 1 AS ord, 'notas'::text AS module, 'Notas'::text AS label,
             'admin_activity_events+audit_logs+notas'::text AS source,
             coalesce((SELECT events FROM ev_agg WHERE module = 'notas'), 0)::int AS events,
             (SELECT operations FROM notas_ops) AS operations,
             (SELECT records_created FROM notas_ops) AS records_created,
             (SELECT records_updated FROM notas_ops) AS records_updated,
             (SELECT n FROM notas_entities) AS unique_entities,
             (SELECT n FROM notas_actors) AS actors,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'notas'), (SELECT last_at FROM notas_ops), (SELECT max(last_at) FROM notas_fact)) AS last_activity_at,
             'Eventos = feed curado académico; operações = lotes/fechos canónicos em audit_logs; records_created/records_updated = notas individuais declaradas pelo lote (inserted_count/updated_count); unique_entities = turmas distintas no feed/audit_logs/notas; actors = actores distintos no feed/audit_logs.'::text AS semantics,
             'partial'::text AS coverage
      UNION ALL
      SELECT 2, 'frequencias', 'Frequências', 'admin_activity_events+audit_logs',
             coalesce((SELECT events FROM ev_agg WHERE module = 'frequencias'), 0)::int,
             (SELECT operations FROM freq_ops),
             (SELECT records_created FROM freq_ops),
             (SELECT records_updated FROM freq_ops),
             (SELECT n FROM freq_entities),
             (SELECT n FROM freq_actors),
             greatest((SELECT last_at FROM ev_agg WHERE module = 'frequencias'), (SELECT last_at FROM freq_ops)),
             'Eventos = feed curado de frequências (FREQUENCIA_UPSERT_BATCH ingerido apenas após esta migração, sem replay histórico); operações = acções canónicas em audit_logs; records_created/records_updated = registos individuais declarados pelo lote; unique_entities = turmas distintas no feed/audit_logs; actors = actores distintos no feed/audit_logs. public.frequencias não tem created_at/updated_at.',
             'partial'
      UNION ALL
      SELECT 3, 'pagamentos', 'Pagamentos', 'admin_activity_events+pagamentos',
             coalesce((SELECT events FROM ev_agg WHERE module = 'pagamentos'), 0)::int,
             (SELECT operations FROM pag),
             (SELECT operations FROM pag),
             NULL::int,
             (SELECT entities FROM pag),
             coalesce((SELECT actors FROM ev_agg WHERE module = 'pagamentos'), 0)::int,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'pagamentos'), (SELECT last_at FROM pag)),
             'Eventos curados financeiros; operações e records_created = pagamentos criados; records_updated não observável nesta fonte; entidades únicas = alunos distintos via mensalidades da mesma escola; vendas sem aluno não entram nas entidades.',
             'partial'
      UNION ALL
      SELECT 4, 'matriculas', 'Matrículas', 'admin_activity_events+matriculas',
             coalesce((SELECT events FROM ev_agg WHERE module = 'matriculas'), 0)::int,
             (SELECT operations FROM mat),
             (SELECT operations FROM mat),
             NULL::int,
             (SELECT entities FROM mat),
             coalesce((SELECT actors FROM ev_agg WHERE module = 'matriculas'), 0)::int,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'matriculas'), (SELECT last_at FROM mat)),
             'Eventos curados de secretaria; operações e records_created = matrículas criadas (registos filhos de lotes não contam como operações); records_updated não observável nesta fonte; entidades únicas = alunos distintos.',
             'partial'
      UNION ALL
      SELECT 5, 'documentos', 'Documentos', 'admin_activity_events+documentos_emitidos',
             coalesce((SELECT events FROM ev_agg WHERE module = 'documentos'), 0)::int,
             (SELECT operations FROM doc),
             (SELECT operations FROM doc),
             NULL::int,
             (SELECT entities FROM doc),
             coalesce((SELECT actors FROM ev_agg WHERE module = 'documentos'), 0)::int,
             greatest((SELECT last_at FROM ev_agg WHERE module = 'documentos'), (SELECT last_at FROM doc)),
             'Eventos curados de documentos emitidos; operações e records_created = linhas criadas em documentos_emitidos; records_updated não observável; entidades únicas = alunos distintos.',
             'partial'
      UNION ALL
      SELECT 6, 'horarios', 'Horários', 'horario_eventos',
             (SELECT operations FROM hor),
             (SELECT operations FROM hor),
             NULL::int,
             NULL::int,
             (SELECT entities FROM hor),
             (SELECT actors FROM hor),
             (SELECT last_at FROM hor),
             'Fonte é o log horario_eventos; cada linha é uma operação registada (DRAFT_SAVE, PUBLISH, UNPUBLISH, DELETE_VERSION); entidades = turmas distintas; contagem de registos criados/actualizados não se aplica ao log.',
             'event_log'
      UNION ALL
      SELECT 7, 'atribuicoes', 'Atribuições', 'turma_disciplinas_professores',
             NULL::int,
             (SELECT operations FROM atr),
             (SELECT operations FROM atr),
             NULL::int,
             (SELECT entities FROM atr),
             NULL::int,
             (SELECT last_at FROM atr),
             'Apenas criação de vínculos em turma_disciplinas_professores (operações = records_created); edições, substituições e remoções não têm log canónico nesta fonte; sem contagem de actores.',
             'creation_only'
    )
    SELECT jsonb_build_object(
      'ok', true, 'section', v_section, 'as_of', v_now, 'days', p_days, 'period', v_period,
      'sources', jsonb_build_object(
        'eventos', 'admin_activity_events / horario_eventos',
        'operacoes', 'audit_logs canónico / pagamentos / matriculas / documentos_emitidos / horario_eventos / turma_disciplinas_professores',
        'records_created_updated', 'audit_logs payload inserted_count/updated_count para notas e frequências; linhas de domínio para fontes de criação'
      ),
      'semantics', jsonb_build_object(
        'events', 'eventos registados no feed curado',
        'operations', 'operações de negócio canónicas realizadas',
        'records_created', 'registos individuais criados declarados pela fonte',
        'records_updated', 'registos individuais actualizados declarados pela fonte'
      ),
      'unmapped_events', (SELECT coalesce(sum(events), 0)::int FROM ev_agg WHERE module = 'outros'),
      'items', coalesce((
        SELECT jsonb_agg(to_jsonb(r) - 'ord' ORDER BY r.ord)
        FROM (
          SELECT ord, module, label, source, events, operations, records_created, records_updated,
                 unique_entities, actors, last_activity_at, semantics, coverage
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
    JOIN public.escolas e ON e.id = eu.escola_id AND e.tenant_type = eu.tenant_type
    JOIN klasse_super_admin_private.school_observability_staff_roles() sr
      ON sr.tenant_type = eu.tenant_type
     AND sr.papel = lower(btrim(eu.papel))
    JOIN public.profiles p ON p.user_id = eu.user_id AND p.deleted_at IS NULL
    WHERE eu.escola_id = p_escola_id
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
        AND al.created_at >= v_history_since AND al.created_at < v_until
        AND coalesce(al.actor_id, al.user_id) IS NOT NULL
        AND (upper(coalesce(al.action, al.acao, '')) = 'LOGIN'
             OR (al.command_center_source = 'portal_report' AND al.action = 'PAGE_VIEW'))
      UNION ALL
      SELECT e.actor_id AS user_id, e.occurred_at AS ts
      FROM public.admin_activity_events e
      WHERE e.escola_id = p_escola_id
        AND e.occurred_at >= v_history_since AND e.occurred_at < v_until
        AND e.actor_id IS NOT NULL
    ) h
    GROUP BY h.user_id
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
      'eligible_members', 'escola_users com papel staff do catálogo canónico compatível com o tenant_type da escola e do vínculo, e perfil activo; aluno, formando, encarregados, papéis desconhecidos e vínculos com tenant_type divergente excluídos',
      'active', 'com evidência validada no período',
      'inactive', 'sem evidência no período mas com evidência na janela histórica observada de 30 dias antes do início do período',
      'never_observed', 'Sem actividade observada na janela histórica; não prova que o membro nunca acedeu',
      'operations', 'contagem de eventos curados do feed, não operações de negócio individualizadas'
    ),
    'eligibility', jsonb_build_object(
      'tenant_reconciled', true,
      'role_catalog_source', 'PAPEIS_ESCOLA_VALIDOS staff subset + admin_secretario alias, seleccionado por tenant_type',
      'allowed_roles', (SELECT jsonb_agg(papel ORDER BY papel) FROM (
        SELECT DISTINCT papel FROM klasse_super_admin_private.school_observability_staff_roles()
      ) r),
      'allowed_roles_by_tenant', jsonb_build_object(
        'k12', (SELECT jsonb_agg(papel ORDER BY papel) FROM klasse_super_admin_private.school_observability_staff_roles() r WHERE r.tenant_type = 'k12'),
        'formacao', (SELECT jsonb_agg(papel ORDER BY papel) FROM klasse_super_admin_private.school_observability_staff_roles() r WHERE r.tenant_type = 'formacao')
      ),
      'excluded_roles', jsonb_build_array('aluno','formando','encarregado','outros_desconhecidos','tenant_type_incompativel'),
      'link_revocation', 'escola_users não possui estado de revogação; membros removidos dessa tabela deixam de ser elegíveis'
    ),
    'summary', jsonb_build_object(
      'eligible_members', (SELECT count(*)::int FROM combined),
      'active', (SELECT count(*)::int FROM statused WHERE status = 'active'),
      'inactive', (SELECT count(*)::int FROM statused WHERE status = 'inactive'),
      'never_observed', (SELECT count(*)::int FROM statused WHERE status = 'never_observed')
    ),
    'coverage', jsonb_build_object(
      'status', 'partial',
      'history_since', v_history_since,
      'history_until', v_until,
      'history_lookback_days', 30,
      'sources', jsonb_build_array('audit_logs:LOGIN','audit_logs:portal_report:PAGE_VIEW','admin_activity_events'),
      'note', 'A janela histórica é limitada a 30 dias antes do início do período e termina no fim do período; actividade posterior não é considerada. Ausência de evidência não prova que o membro nunca acedeu; o histórico de auditoria é parcial.'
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
  p_to_date date DEFAULT NULL,
  p_as_of timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT klasse_super_admin_private.school_observability_v1(
    p_escola_id, p_section, p_days, p_limit, p_cursor_at, p_cursor_id, p_from_date, p_to_date, p_as_of
  );
$$;

REVOKE ALL ON FUNCTION klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION klasse_super_admin_private.school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date,timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_admin_school_observability_v1(uuid,text,integer,integer,timestamptz,text,date,date,timestamptz) TO authenticated;

COMMIT;
