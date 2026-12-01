\set ON_ERROR_STOP on
-- Independent disposable PG17 database. Exact reviewed RAA bodies, minimal synthetic tables;
-- no historical replay, no real students, no mutation of an existing project.
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN auth.uid()='20000000-0000-4000-8000-000000000001'::uuid THEN '10000000-0000-4000-8000-000000000001'::uuid
 WHEN auth.uid()='20000000-0000-4000-8000-000000000003'::uuid THEN '3744879f-2e19-4671-8995-78604302d8c5'::uuid
 WHEN auth.uid()='40000000-0000-4000-8000-000000000001'::uuid THEN '10000000-0000-4000-8000-000000000001'::uuid END
$$;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo integer,status text,ativo boolean,status_fecho_origem text);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo integer,nivel_ensino text,status_fecho text,classe_id uuid,regime jsonb);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,numero integer);
CREATE TABLE public.historico_anos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,ano_letivo integer,ano_letivo_id uuid,snapshot_status text,resultado_final text);
CREATE TABLE public.historico_snapshot_locks(escola_id uuid,matricula_id uuid,ano_letivo_id uuid,status text,historico_ano_id uuid);
CREATE TABLE public.academic_transition_cohort_members(escola_id uuid,cohort_id uuid,matricula_origem_id uuid,aluno_id uuid,status text);
CREATE TABLE public.academic_transition_cohorts(id uuid,escola_id uuid,ativo boolean,modo text,ano_origem integer,ano_destino integer,expira_em date);
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,avaliacao_id uuid,valor numeric,metadata jsonb);
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.historico_disciplinas(id uuid PRIMARY KEY,historico_ano_id uuid);
CREATE TABLE public.curtume_2025_notas_conferidas(escola_id uuid,matricula_id uuid,historico_ano_id uuid,fontes_hash text);
CREATE TABLE public.audit_logs(escola_id uuid,entity_id text,actor_id uuid,action text,details jsonb);
CREATE TABLE public.promocoes_com_pendencias(id uuid,escola_id uuid,matricula_origem_id uuid,status text,pendencias jsonb,motivo text,created_at timestamptz);
-- Only dependencies outside the refactor are stubs. The historical body and hash computation are exact.
CREATE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT regime FROM public.turmas WHERE id=$1 $$;
CREATE FUNCTION public.curtume_2025_mfd_mirror_valid(uuid,uuid,uuid,numeric,jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION internal.klasse_raw_resolve_raa_decreto_for_matricula(uuid,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULL::jsonb $$;
CREATE FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula_generic(uuid,uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('decision','pendente','destino','aguardar_dados') $$;
CREATE FUNCTION internal.klasse_grade_staff(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IN ('20000000-0000-4000-8000-000000000001'::uuid,'20000000-0000-4000-8000-000000000003'::uuid) AND public.current_tenant_escola_id()=$1 $$;
CREATE FUNCTION internal.klasse_grade_portal_owner(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.matriculas WHERE escola_id=$1 AND id=$2 AND aluno_id=auth.uid()) $$;
CREATE FUNCTION internal.klasse_grade_portal_published(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public.curtume_2025_fontes_hash(p_escola_id uuid, p_matricula_id uuid, p_historico_ano_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT pg_catalog.md5(
    coalesce((SELECT string_agg(
      to_jsonb(n)::text || '|' || coalesce(to_jsonb(a)::text,'null'),
      E'\n' ORDER BY n.id)
      FROM public.notas n
      LEFT JOIN public.avaliacoes a ON a.escola_id=n.escola_id AND a.id=n.avaliacao_id
      WHERE n.escola_id=p_escola_id AND n.matricula_id=p_matricula_id
    ),'SEM_NOTAS')
    || '||' ||
    coalesce((SELECT string_agg(to_jsonb(hd)::text, E'\n' ORDER BY hd.id)
      FROM public.historico_disciplinas hd
      WHERE hd.historico_ano_id=p_historico_ano_id
    ),'SEM_PAUTA')
  );
$function$;
CREATE OR REPLACE FUNCTION public.balcao_origem_percurso_elegivel(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
SELECT public.safe_auth_uid() IS NOT NULL AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id AND EXISTS(
 SELECT 1 FROM public.matriculas m JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id AND y.ano=m.ano_letivo
 WHERE m.id=p_matricula_id AND m.escola_id=p_escola_id AND m.turma_id IS NOT NULL AND y.ativo=false AND m.ativo=false
 AND (m.status='pendente' AND coalesce(m.status_fecho_origem,'manual')='manual' OR m.status='concluido' AND m.status_fecho_origem IN ('manual','override_admin'))
 AND (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo)=1
 AND EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.ano>y.ano)
 AND NOT EXISTS(SELECT 1 FROM public.matriculas other WHERE other.escola_id=m.escola_id AND other.aluno_id=m.aluno_id AND other.ano_letivo=m.ano_letivo AND other.id<>m.id));
$function$;
CREATE OR REPLACE FUNCTION public.curtume_2025_notas_conferidas_validas(p_escola_id uuid, p_matricula_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_h uuid; v_hash text;
BEGIN
  IF p_escola_id IS DISTINCT FROM '3744879f-2e19-4671-8995-78604302d8c5'::uuid
    OR p_matricula_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
    RETURN false;
  END IF;
  SELECT h.id INTO v_h
  FROM public.historico_anos h
  JOIN public.matriculas m ON m.id=h.matricula_id AND m.escola_id=h.escola_id
  WHERE h.escola_id=p_escola_id AND h.ano_letivo=2025
    AND h.matricula_id=p_matricula_id AND h.snapshot_status IN ('aberto','fechado')
    AND m.ano_letivo=2025 AND m.session_id=h.ano_letivo_id
    AND m.status='concluido' AND NOT m.ativo
    AND m.status_fecho_origem='override_admin';
  IF v_h IS NULL THEN RETURN false; END IF;
  SELECT r.fontes_hash INTO v_hash
    FROM public.curtume_2025_notas_conferidas r
   WHERE r.escola_id=p_escola_id AND r.matricula_id=p_matricula_id
     AND r.historico_ano_id=v_h;
  IF v_hash IS NULL THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM public.notas n
                 WHERE n.escola_id=p_escola_id AND n.matricula_id=p_matricula_id)
     AND v_hash=public.curtume_2025_fontes_hash(p_escola_id,p_matricula_id,v_h);
END;
$function$;
CREATE OR REPLACE FUNCTION internal.klasse_grade_trusted()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(current_setting('role',true),'')='service_role'
 or ((select auth.uid()) is null and coalesce(current_setting('role',true),'') in ('none','postgres','supabase_admin')
 and session_user in ('postgres','supabase_admin'));
$function$;
CREATE OR REPLACE FUNCTION internal.klasse_progression_allowed(p_escola uuid, p_matricula uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.matriculas m where m.escola_id=p_escola and m.id=p_matricula
 and (internal.klasse_grade_trusted() or internal.klasse_grade_staff(p_escola) or internal.klasse_grade_portal_owner(p_escola,p_matricula)));
$function$;
CREATE OR REPLACE FUNCTION internal.klasse_progression_projection(p_escola uuid, p_matricula uuid, p_result jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select case when p_result is null then null
 when internal.klasse_grade_trusted() or internal.klasse_grade_staff(p_escola) or internal.klasse_grade_portal_published(p_escola,p_matricula,0)
 then p_result
 else jsonb_build_object(
 'decision',p_result->'decision','destino',p_result->'destino','motivo',p_result->'motivo',
 'regime',p_result->'regime','etapa_destino',p_result->'etapa_destino',
 'disciplina_ids_pendentes',coalesce(p_result->'disciplina_ids_pendentes','[]'::jsonb),
 'efetivacao_matricula_bloqueada',coalesce(p_result->'efetivacao_matricula_bloqueada','false'::jsonb),
 'disciplinas','[]'::jsonb,'grade_details_restricted',true) end;
$function$;
CREATE OR REPLACE FUNCTION internal.klasse_raw_resolve_raa_progression_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_legal jsonb;
  v_authorized record;
  v_historic record;
  v_regime jsonb;
  v_terminale boolean;
BEGIN
  -- The final legal snapshot is the authority only for a documented
  -- school decision in a valid, approved 2025->2026 historical cohort.
  -- This branch never changes grades or automatically decides an outcome.
  IF public.safe_auth_uid() IS NOT NULL
     AND public.current_tenant_escola_id() IS NOT DISTINCT FROM p_escola_id
  THEN
    SELECT m.id AS matricula_id, m.turma_id, h.id AS historico_id,
           h.resultado_final AS resultado
      INTO v_historic
    FROM public.matriculas m
    JOIN public.historico_anos h
      ON h.escola_id=m.escola_id AND h.aluno_id=m.aluno_id
      AND h.matricula_id=m.id AND h.ano_letivo=m.ano_letivo
      AND h.ano_letivo_id=m.session_id
    WHERE m.escola_id=p_escola_id AND m.id=p_matricula_id
      AND m.status='concluido' AND m.ativo=false
      AND m.status_fecho_origem='override_admin'
      AND h.snapshot_status='fechado'
      AND h.resultado_final IN ('aprovado','reprovado','concluido')
      AND EXISTS (
        SELECT 1 FROM public.historico_snapshot_locks sl
        WHERE sl.escola_id=p_escola_id AND sl.matricula_id=m.id
          AND sl.ano_letivo_id=m.session_id AND sl.status='fechado'
          AND sl.historico_ano_id=h.id
      )
      AND (public.balcao_origem_percurso_elegivel(p_escola_id,p_matricula_id) OR EXISTS (
        SELECT 1 FROM public.academic_transition_cohort_members cm
        JOIN public.academic_transition_cohorts c
          ON c.id=cm.cohort_id AND c.escola_id=cm.escola_id
        WHERE cm.escola_id=p_escola_id
          AND cm.matricula_origem_id=m.id
          AND cm.aluno_id=m.aluno_id AND cm.status='elegivel'
          AND c.ativo AND c.modo='virada_assistida_sem_notas'
          AND c.ano_origem=m.ano_letivo
          AND c.ano_destino=m.ano_letivo+1
          AND (c.expira_em IS NULL OR c.expira_em >= (now() AT TIME ZONE 'Africa/Luanda')::date)
      ))
      AND (NOT EXISTS (
        SELECT 1 FROM public.notas n
        WHERE n.escola_id=p_escola_id AND n.matricula_id=m.id
          AND NOT public.curtume_2025_mfd_mirror_valid(
            n.escola_id,n.matricula_id,n.avaliacao_id,n.valor,n.metadata)
      ) OR public.curtume_2025_notas_conferidas_validas(p_escola_id,m.id))
      AND EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.escola_id=p_escola_id
          AND a.entity_id=m.id::text
          AND a.actor_id IS NOT NULL
          AND a.action='MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO'
          AND a.details->>'fonte'='declaracao_administrativa_escola'
          AND a.details->>'ratificacao'='true'
          AND a.details->>'papel_autorizado' IN ('secretaria','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor')
          AND a.details->>'historico_ano_id'=h.id::text
          AND a.details->>'resultado_final'=h.resultado_final
          AND length(btrim(coalesce(a.details->>'referencia_documental','')))>=8
          AND length(btrim(coalesce(a.details->>'motivo','')))>=12
      )
    LIMIT 1;
    IF v_historic.matricula_id IS NOT NULL THEN
      v_regime := public.resolve_regime_academico(v_historic.turma_id);
      -- Approved final-cycle learners have completed the cycle: do not
      -- reinterpret their ratified 9th-class approval as an ordinary move.
      v_terminale := v_historic.resultado = 'aprovado' AND (
        COALESCE((v_regime->>'eh_classe_exame')::boolean,false)
        OR (v_regime->>'nivel_ensino'='primario'
            AND (v_regime->>'classe_num')::integer=6)
        OR (v_regime->>'nivel_ensino'='secundario'
            AND (v_regime->>'classe_num')::integer=12)
        OR (v_regime->>'nivel_ensino'='eja'
            AND (COALESCE((v_regime->>'modulo_numero')::integer,0)=3
                 OR COALESCE((v_regime->>'ano_numero')::integer,0)=2))
      );
      -- Many schools mark 6ª as an exam class. The exam flag must not
      -- suppress an explicitly configured, open 7ª secondary continuation.
      IF v_historic.resultado='aprovado'
         AND v_regime->>'nivel_ensino'='primario'
         AND (v_regime->>'classe_num')::integer=6
         AND EXISTS (
           SELECT 1 FROM public.matriculas src
           JOIN public.anos_letivos ay ON ay.escola_id=src.escola_id
             AND ay.ano=src.ano_letivo+1 AND ay.ativo=true
           JOIN public.turmas dt ON dt.escola_id=src.escola_id
             AND dt.session_id=ay.id AND dt.ano_letivo=ay.ano
             AND dt.nivel_ensino='secundario'
             AND lower(coalesce(dt.status_fecho,'aberto'))='aberto'
           JOIN public.classes dc ON dc.id=dt.classe_id
             AND dc.escola_id=dt.escola_id AND dc.numero=7
           WHERE src.id=p_matricula_id AND src.escola_id=p_escola_id
         )
      THEN v_terminale := false; END IF;
      RETURN jsonb_build_object(
        'decision', CASE WHEN v_terminale THEN 'concluiu' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'transitou'
               WHEN 'reprovado' THEN 'retido' ELSE 'concluiu' END END,
        'destino', CASE WHEN v_terminale THEN 'conclusao' ELSE
          CASE v_historic.resultado WHEN 'aprovado' THEN 'proxima_etapa'
               WHEN 'reprovado' THEN 'mesma_etapa' ELSE 'conclusao' END END,
        'motivo','historico_documental_ratificado',
        'fonte_decisao','historico_documental_ratificado',
        'historico_ano_id',v_historic.historico_id,
        'disciplina_ids_pendentes','[]'::jsonb,
        'regime',v_regime,
        'etapa_destino',null,
        'efetivacao_matricula_bloqueada',false
      );
    END IF;
  END IF;

  SELECT id, pendencias, motivo INTO v_authorized
  FROM public.promocoes_com_pendencias
  WHERE escola_id = p_escola_id
    AND matricula_origem_id = p_matricula_id
    AND status = 'autorizada'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_authorized.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'decision', 'transitou',
      'destino', 'proxima_etapa',
      'motivo', 'promovido_com_pendencias',
      'autorizacao_id', v_authorized.id,
      'disciplina_ids_pendentes', v_authorized.pendencias,
      'proximo_passo', 'Lançar e fechar as notas pendentes da matrícula de origem.'
    );
  END IF;

  v_legal := internal.klasse_raw_resolve_raa_decreto_for_matricula(p_escola_id, p_matricula_id);
  IF v_legal IS NOT NULL THEN
    RETURN v_legal;
  END IF;

  BEGIN
    RETURN internal.klasse_raw_resolve_raa_progression_for_matricula_generic(p_escola_id, p_matricula_id);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%RAA_PROGRESSION_POLICY_NOT_CONFIGURED%' THEN
      RETURN jsonb_build_object(
        'decision', 'pendente', 'destino', 'aguardar_dados', 'motivo', 'dados_pendentes',
        'disciplina_ids_pendentes', '[]'::jsonb,
        'proximo_passo', 'Configurar a política de progressão e concluir as notas finais da matrícula.'
      );
    END IF;
    RAISE;
  END;
END;
$function$;
CREATE OR REPLACE FUNCTION public.resolve_raa_progression_for_matricula(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not internal.klasse_progression_allowed(p_escola_id,p_matricula_id) then raise exception 'ACADEMIC_FORBIDDEN' using errcode='42501'; end if;
 return internal.klasse_progression_projection(p_escola_id,p_matricula_id,internal.klasse_raw_resolve_raa_progression_for_matricula(p_escola_id,p_matricula_id));
end $function$;
REVOKE ALL ON FUNCTION public.resolve_raa_progression_for_matricula(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resolve_raa_progression_for_matricula(uuid,uuid) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.balcao_origem_percurso_elegivel(uuid,uuid),public.curtume_2025_notas_conferidas_validas(uuid,uuid),public.curtume_2025_fontes_hash(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.balcao_origem_percurso_elegivel(uuid,uuid),public.curtume_2025_notas_conferidas_validas(uuid,uuid),public.curtume_2025_fontes_hash(uuid,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION internal.klasse_grade_trusted(),internal.klasse_progression_allowed(uuid,uuid),internal.klasse_progression_projection(uuid,uuid,jsonb),internal.klasse_raw_resolve_raa_progression_for_matricula(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.anos_letivos VALUES ('a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',2025,false),('a0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',2026,true),('a0000000-0000-4000-8000-000000000003','3744879f-2e19-4671-8995-78604302d8c5',2025,false),('a0000000-0000-4000-8000-000000000004','3744879f-2e19-4671-8995-78604302d8c5',2026,true);
INSERT INTO public.classes VALUES ('c0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',7),('c0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',9),('c0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',6),('c0000000-0000-4000-8000-000000000004','3744879f-2e19-4671-8995-78604302d8c5',7),('c0000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001',7);
INSERT INTO public.turmas VALUES
 ('b0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'secundario','fechado','c0000000-0000-4000-8000-000000000001','{"classe_num":7,"nivel_ensino":"secundario"}'),
 ('b0000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'secundario','fechado','c0000000-0000-4000-8000-000000000002','{"classe_num":9,"nivel_ensino":"secundario","eh_classe_exame":true}'),
 ('b0000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'primario','fechado','c0000000-0000-4000-8000-000000000003','{"classe_num":6,"nivel_ensino":"primario","eh_classe_exame":true}'),
 ('b0000000-0000-4000-8000-000000000004','3744879f-2e19-4671-8995-78604302d8c5','a0000000-0000-4000-8000-000000000003',2025,'secundario','fechado','c0000000-0000-4000-8000-000000000004','{"classe_num":7,"nivel_ensino":"secundario"}'),
 ('b0000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',2026,'secundario','aberto','c0000000-0000-4000-8000-000000000005','{"classe_num":7,"nivel_ensino":"secundario"}');
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',2025,'a0000000-0000-4000-8000-000000000001','fechado','aprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','fechado','60000000-0000-4000-8000-000000000001');
INSERT INTO public.audit_logs VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000001','resultado_final','aprovado','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000002',2025,'a0000000-0000-4000-8000-000000000001','fechado','reprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','fechado','60000000-0000-4000-8000-000000000002');
INSERT INTO public.audit_logs VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000002','resultado_final','reprovado','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','b0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','50000000-0000-4000-8000-000000000003',2025,'a0000000-0000-4000-8000-000000000001','fechado','aprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','fechado','60000000-0000-4000-8000-000000000003');
INSERT INTO public.audit_logs VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000003','resultado_final','aprovado','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000004','b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000004','50000000-0000-4000-8000-000000000004',2025,'a0000000-0000-4000-8000-000000000001','fechado','aprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','fechado','60000000-0000-4000-8000-000000000004');
INSERT INTO public.audit_logs VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000004','resultado_final','aprovado','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000005','b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000005','50000000-0000-4000-8000-000000000005',2025,'a0000000-0000-4000-8000-000000000001','fechado','concluido');
INSERT INTO public.historico_snapshot_locks VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000001','fechado','60000000-0000-4000-8000-000000000005');
INSERT INTO public.audit_logs VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000005','resultado_final','concluido','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000006','b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000006','50000000-0000-4000-8000-000000000006',2025,'a0000000-0000-4000-8000-000000000001','fechado','aprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-000000000001','fechado','60000000-0000-4000-8000-000000000006');
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000007','3744879f-2e19-4671-8995-78604302d8c5','40000000-0000-4000-8000-000000000007','b0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000003',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000007','3744879f-2e19-4671-8995-78604302d8c5','40000000-0000-4000-8000-000000000007','50000000-0000-4000-8000-000000000007',2025,'a0000000-0000-4000-8000-000000000003','fechado','aprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000003','fechado','60000000-0000-4000-8000-000000000007');
INSERT INTO public.audit_logs VALUES ('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000007','resultado_final','aprovado','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.matriculas VALUES ('50000000-0000-4000-8000-000000000008','3744879f-2e19-4671-8995-78604302d8c5','40000000-0000-4000-8000-000000000008','b0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000003',2025,'concluido',false,'override_admin');
INSERT INTO public.historico_anos VALUES ('60000000-0000-4000-8000-000000000008','3744879f-2e19-4671-8995-78604302d8c5','40000000-0000-4000-8000-000000000008','50000000-0000-4000-8000-000000000008',2025,'a0000000-0000-4000-8000-000000000003','fechado','aprovado');
INSERT INTO public.historico_snapshot_locks VALUES ('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000008','a0000000-0000-4000-8000-000000000003','fechado','60000000-0000-4000-8000-000000000008');
INSERT INTO public.audit_logs VALUES ('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000008','20000000-0000-4000-8000-000000000001','MATRICULA_ORIGEM_RESULTADO_ACADEMICO_REGISTADO',jsonb_build_object('fonte','declaracao_administrativa_escola','ratificacao','true','papel_autorizado','secretaria','historico_ano_id','60000000-0000-4000-8000-000000000008','resultado_final','aprovado','referencia_documental','pauta fixture','motivo','motivo de fixture'));
INSERT INTO public.notas VALUES ('70000000-0000-4000-8000-000000000007','3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007','80000000-0000-4000-8000-000000000007',12,'{}'),('70000000-0000-4000-8000-000000000008','3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000008','80000000-0000-4000-8000-000000000008',12,'{}');
INSERT INTO public.curtume_2025_notas_conferidas VALUES ('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007','60000000-0000-4000-8000-000000000007',public.curtume_2025_fontes_hash('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007','60000000-0000-4000-8000-000000000007'));
-- Demonstrate the actual divergence before applying the candidate.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$ BEGIN
 IF public.resolve_raa_progression_for_matricula('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001')->>'decision' IS DISTINCT FROM 'transitou' THEN RAISE EXCEPTION 'human baseline'; END IF;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$ BEGIN
 IF public.resolve_raa_progression_for_matricula('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001')->>'decision' IS DISTINCT FROM 'pendente' THEN RAISE EXCEPTION 'baseline divergence not reproduced'; END IF;
END $$;
RESET ROLE;
\ir renewal_raa_parity.sql
DO $$ BEGIN
 IF has_function_privilege('authenticated','internal.klasse_raa_historical_origin_data(uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','internal.klasse_raa_historical_review_data(uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.resolve_raa_progression_for_matricula(uuid,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.balcao_origem_percurso_elegivel(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'academic ACL widened'; END IF;
END $$;
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$
DECLARE actual jsonb; i integer; expected_decision text[]:=ARRAY['transitou','retido','concluiu','transitou','concluiu','pendente','transitou','pendente']; s uuid; mid uuid;
BEGIN
 FOR i IN 1..8 LOOP
  s:=CASE WHEN i>=7 THEN '3744879f-2e19-4671-8995-78604302d8c5'::uuid ELSE '10000000-0000-4000-8000-000000000001'::uuid END;
  mid:=('50000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
  actual:=public.resolve_raa_progression_for_matricula(s,mid);
  IF actual->>'decision' IS DISTINCT FROM expected_decision[i] THEN RAISE EXCEPTION 'service parity case % %',i,actual->>'decision'; END IF;
  IF i NOT IN (6,8) AND actual->>'fonte_decisao' IS DISTINCT FROM 'historico_documental_ratificado' THEN RAISE EXCEPTION 'missing ratification case %',i; END IF;
 END LOOP;
 IF public.balcao_origem_percurso_elegivel('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001') OR public.curtume_2025_notas_conferidas_validas('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007') THEN RAISE EXCEPTION 'public human helper guard changed'; END IF;
 BEGIN PERFORM public.resolve_raa_progression_for_matricula('10000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000001'); RAISE EXCEPTION 'cross school resolved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE i integer; actual jsonb; expected_decision text[]:=ARRAY['transitou','retido','concluiu','transitou','concluiu','pendente'];
BEGIN
 FOR i IN 1..6 LOOP
  actual:=public.resolve_raa_progression_for_matricula('10000000-0000-4000-8000-000000000001',('50000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid);
  IF actual->>'decision' IS DISTINCT FROM expected_decision[i] THEN RAISE EXCEPTION 'human parity case %',i; END IF;
 END LOOP;
 BEGIN PERFORM public.resolve_raa_progression_for_matricula('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007'); RAISE EXCEPTION 'staff cross school resolved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000003',false);
DO $$ BEGIN
 IF public.resolve_raa_progression_for_matricula('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007')->>'decision' IS DISTINCT FROM 'transitou'
 OR public.resolve_raa_progression_for_matricula('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000008')->>'decision' IS DISTINCT FROM 'pendente'
 THEN RAISE EXCEPTION 'review evidence parity'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000001',false);
DO $$
DECLARE actual jsonb;
BEGIN
 actual:=public.resolve_raa_progression_for_matricula('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001');
 IF actual->>'decision' IS DISTINCT FROM 'transitou' OR actual->>'grade_details_restricted' IS DISTINCT FROM 'true' OR actual ? 'historico_ano_id' THEN RAISE EXCEPTION 'portal projection changed'; END IF;
 BEGIN PERFORM public.resolve_raa_progression_for_matricula('10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'other student resolved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- A note change invalidates the previously reviewed hash, even for the service.
UPDATE public.notas SET valor=13 WHERE id='70000000-0000-4000-8000-000000000007';
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub','',false);
DO $$ BEGIN
 IF public.resolve_raa_progression_for_matricula('3744879f-2e19-4671-8995-78604302d8c5','50000000-0000-4000-8000-000000000007')->>'decision' IS DISTINCT FROM 'pendente' THEN RAISE EXCEPTION 'stale proof accepted'; END IF;
END $$;
RESET ROLE;
