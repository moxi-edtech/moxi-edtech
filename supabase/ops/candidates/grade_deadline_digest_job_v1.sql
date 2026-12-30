-- grade_deadline_digest_job_v1 — candidato, NÃO aplicado em produção.
-- Contrato do job diário de prazos de notas (marcos 7/3/1/expirado):
-- gate por escola (desligado por omissão), opt-in persistido, log de
-- idempotência e grade_deadline_job_snapshot_v1 (só service_role).
--
-- Núcleo partilhado: klasse_private.school_grade_progress_core_v1 é o corpo
-- v2 do leitor canónico (school_grade_progress_read_v2.sql, produção desde
-- #816) sem o bloco de autenticação; o leitor de sessão mantém autorização
-- exacta e delega no núcleo, o job chama o núcleo com visibilidade total
-- da escola gated. Uma só lógica de estados/contagens — sem segundo
-- diagnóstico, sem impersonar utilizador.
-- Predecessores aceites: corpo privado v1 (homologação, c2a7f623…) ou v2
-- (produção, 937d6cc3…); qualquer outro estado aborta.
--
-- Correcções incluídas: enqueue_outbox_event recusava o job (can_manage_school
-- exige sessão; service_role passa a poder enfileirar, padrão get_users_by_role)
-- e get_users_by_role recusava 'diretor_pedagogico' na
-- allowlist de destinatários, por isso dispatchDirectorNotificacao (#818)
-- falhava recipients_error e nenhum director era notificado. Diff mínimo:
-- +diretor_pedagogico nos destinatários permitidos e nos alvos que um
-- Director Pedagógico actor pode consultar (directores da própria escola).
--
-- Custo/volume: 1 snapshot agregado por escola gated por execução diária;
-- acções só nos 4 marcos/trimestre; 1 e-mail por pessoa/marco (nunca por
-- nota/pauta); log com PK na chave impede duplicados entre execuções.
-- Tecto exacto do agregado por professor: 2000 pautas (o mesmo da #810);
-- acima, contagens por professor ficam null e pendências vazias — nunca
-- parcial apresentado como exacto.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $guard$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)'))
      NOT IN ('c2a7f623f089fc6c1e95a4064a63073b','937d6cc3aa94f53051fe46e9da0ec63f')
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid)')) IS DISTINCT FROM '87f8f7b53d466a18ab67bb4a5b5e0ffa'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.get_users_by_role(uuid,user_role[])')) IS DISTINCT FROM '5248f2808ff175ceaccfa73e2b06fe7f'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM 'faec644fca446ffb7cd52edc49165304'
 OR to_regprocedure('klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean)') IS NOT NULL
 OR to_regprocedure('public.grade_deadline_job_snapshot_v1(uuid)') IS NOT NULL
 OR to_regclass('public.grade_deadline_digest_gates') IS NOT NULL
 OR to_regclass('public.notificacao_email_preferencias') IS NOT NULL
 OR to_regclass('public.grade_deadline_dispatch_log') IS NOT NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.enqueue_outbox_event(uuid,text,jsonb,uuid,text)')) IS DISTINCT FROM 'dc0b13e7491365a1be2b954757f2c54d'
 OR to_regprocedure('klasse_private.school_grade_required_components(uuid,uuid)') IS NULL
 OR to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL
 OR to_regprocedure('internal.matricula_curricular_enabled_v1()') IS NULL
 OR to_regprocedure('cc_security.is_enforced(uuid)') IS NULL
 OR to_regprocedure('cc_security.is_school_admin(uuid)') IS NULL
 OR to_regprocedure('internal.raa_general_period_components_v1(jsonb,integer)') IS NULL
 THEN RAISE EXCEPTION 'GRADE_DEADLINE_JOB_BASELINE_CHANGED'; END IF;
END $guard$;

CREATE FUNCTION klasse_private.school_grade_progress_core_v1(p_school uuid,p_year uuid,p_period uuid,p_q text,p_state text,p_offset integer,p_teacher uuid,p_all_visible boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $core$
DECLARE term integer; year_number integer; result jsonb; v_all_visible boolean; v_curricular_enabled boolean;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR p_q IS NULL OR length(p_q)>100
 OR p_state IS NULL OR p_state NOT IN ('todos','concluida','por_concluir','notas_pendentes','sem_alunos','indisponivel')
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_INVALID' USING ERRCODE='22023'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.concluir_pauta_trimestral(uuid,uuid,uuid)')) IS DISTINCT FROM 'faec644fca446ffb7cd52edc49165304'
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_CONTRACT_CHANGED' USING ERRCODE='55000'; END IF;
 SELECT y.ano,p.numero INTO year_number,term
 FROM public.anos_letivos y JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=y.escola_id
 WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL
 AND p.id=p_period AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3;
 IF NOT FOUND OR (SELECT count(*) FROM public.periodos_letivos p WHERE p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=term)<>1
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PERIOD_DENIED' USING ERRCODE='42501'; END IF;
 v_all_visible := p_all_visible;
 v_curricular_enabled := internal.matricula_curricular_enabled_v1();
 WITH offerings_raw AS MATERIALIZED (
  SELECT td.id,td.turma_id,t.nome AS turma_nome,t.turno,cm.disciplina_id,dc.nome AS disciplina_nome,td.professor_id,pf.nome AS professor_nome,
   pc.id AS conclusao_id,pc.concluido_em,pc.total_alunos AS alunos_concluidos,pc.total_componentes AS componentes_concluidos,
   t.curso_id,t.classe_id,cm.avaliacao_mode,cm.avaliacao_modelo_id,cm.avaliacao_disciplina_id,td.avaliacao_modelo_snapshot,
   (t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND NOT EXISTS(
    SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_school AND po.turma_id=t.id AND po.periodo_letivo_id=p_period AND po.status='SUCCESS')) AS open_class,
   NOT EXISTS(SELECT 1 FROM public.turma_disciplinas other JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=other.escola_id
     JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=om.escola_id
     WHERE other.escola_id=p_school AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=cm.disciplina_id AND om.ativo
       AND oc.ano_letivo_id=p_year AND oc.status='published') AS unique_offering
  FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=year_number
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id AND cc.ano_letivo_id=p_year
  LEFT JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_school
  LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=p_school
  LEFT JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
  LEFT JOIN public.pauta_conclusoes pc ON pc.escola_id=p_school AND pc.turma_disciplina_id=td.id AND pc.periodo_letivo_id=p_period
  WHERE td.escola_id=p_school AND (p_teacher IS NULL OR td.professor_id=p_teacher)
    AND (v_all_visible OR cc_security.allowed_turma(p_school,t.id,year_number))
    AND (pc.id IS NOT NULL OR (cm.ativo AND cc.status='published'))
    AND (pc.id IS NOT NULL OR coalesce(array_length(td.periodos_ativos,1),0)=0 OR term=ANY(td.periodos_ativos))
    AND (p_q='' OR strpos(lower(concat_ws(' ',t.nome,t.turno,dc.nome,pf.nome)),lower(p_q))>0)
 ), model_keys AS MATERIALIZED (
  SELECT curso_id,classe_id,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,avaliacao_modelo_snapshot,
   coalesce(internal.raa_general_period_components_v1(avaliacao_modelo_snapshot,term),klasse_private.school_grade_required_components(p_school,(array_agg(id ORDER BY id))[1])) AS required
  FROM offerings_raw WHERE conclusao_id IS NULL
  GROUP BY curso_id,classe_id,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,avaliacao_modelo_snapshot
 ), offerings AS MATERIALIZED (
  SELECT o.*, CASE WHEN o.conclusao_id IS NULL THEN k.required END AS required
  FROM offerings_raw o
  LEFT JOIN model_keys k ON o.conclusao_id IS NULL
   AND k.curso_id=o.curso_id AND k.classe_id=o.classe_id
   AND k.avaliacao_mode IS NOT DISTINCT FROM o.avaliacao_mode
   AND k.avaliacao_modelo_id IS NOT DISTINCT FROM o.avaliacao_modelo_id
   AND k.avaliacao_disciplina_id IS NOT DISTINCT FROM o.avaliacao_disciplina_id
   AND k.avaliacao_modelo_snapshot IS NOT DISTINCT FROM o.avaliacao_modelo_snapshot
 ), opcao_matriculas AS MATERIALIZED (
  SELECT DISTINCT op.matricula_id FROM internal.matricula_curricular_opcoes op
  JOIN public.matriculas m ON m.id=op.matricula_id AND m.escola_id=p_school AND m.session_id=p_year
  WHERE v_curricular_enabled
 ), roster AS MATERIALIZED (
  SELECT o.id,m.id AS matricula_id,m.aluno_id
  FROM offerings o JOIN public.matriculas m ON m.escola_id=p_school AND m.turma_id=o.turma_id AND m.session_id=p_year
  LEFT JOIN opcao_matriculas op ON op.matricula_id=m.id
  WHERE o.conclusao_id IS NULL AND o.open_class AND o.unique_offering AND m.ativo IS TRUE
    AND (op.matricula_id IS NULL OR internal.matricula_curricular_eligible_v1(p_school,m.id,o.id))
 ), aluno_visible AS MATERIALIZED (
  SELECT DISTINCT aluno_id,cc_security.allowed_aluno(p_school,aluno_id) AS visible
  FROM roster WHERE NOT v_all_visible
 ), roster_counts AS (
  SELECT r.id,count(*) AS total,count(DISTINCT r.aluno_id) AS students,
   (v_all_visible OR bool_and(v.visible IS TRUE)) AS all_visible
  FROM roster r LEFT JOIN aluno_visible v ON v.aluno_id=r.aluno_id GROUP BY r.id
 ), recorded AS MATERIALIZED (
  SELECT DISTINCT n.matricula_id,av.turma_disciplina_id AS offering_id,
   CASE WHEN upper(trim(av.tipo)) IN ('NPT','PT') THEN 'NPT' ELSE upper(trim(av.tipo)) END AS tipo_norm
  FROM public.notas n
  JOIN public.avaliacoes av ON av.id=n.avaliacao_id AND av.escola_id=n.escola_id
  JOIN offerings o ON o.id=av.turma_disciplina_id AND o.conclusao_id IS NULL
  WHERE n.escola_id=p_school AND av.periodo_letivo_id=p_period AND av.trimestre=term
    AND n.valor IS NOT NULL
 ), component_counts AS (
  SELECT o.id,required.tipo,count(r.matricula_id) AS total,
   count(r.matricula_id) FILTER(WHERE rec.matricula_id IS NOT NULL) AS recorded
  FROM offerings o CROSS JOIN LATERAL unnest(o.required) required(tipo)
  JOIN roster r ON r.id=o.id
  LEFT JOIN recorded rec ON rec.matricula_id=r.matricula_id AND rec.offering_id=o.id
   AND rec.tipo_norm=CASE WHEN required.tipo IN ('NPT','PT') THEN 'NPT' ELSE required.tipo END
  GROUP BY o.id,required.tipo
 ), totals AS (
  SELECT id,sum(total-recorded)::bigint AS missing,sum(total)::bigint AS expected,
   jsonb_agg(jsonb_build_object('tipo',tipo,'total',total,'registadas',recorded,'pendentes',total-recorded) ORDER BY tipo) AS components
  FROM component_counts GROUP BY id
 ), rows AS MATERIALIZED (
  SELECT o.id,o.turma_id,o.turma_nome,o.turno,o.disciplina_id,o.disciplina_nome,o.professor_id,o.professor_nome,o.concluido_em,
   CASE WHEN o.conclusao_id IS NOT NULL THEN 'concluida'
    WHEN o.open_class IS DISTINCT FROM true OR NOT o.unique_offering OR o.required IS NULL OR cardinality(o.required)=0 OR (r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible)) THEN 'indisponivel'
    WHEN coalesce(r.total,0)=0 THEN 'sem_alunos' WHEN x.missing=0 THEN 'por_concluir' ELSE 'notas_pendentes' END AS estado,
   CASE WHEN o.conclusao_id IS NOT NULL THEN NULL
    WHEN o.open_class IS DISTINCT FROM true THEN 'Registo encerrado, turma inactiva ou pauta oficial emitida; sem recálculo.'
    WHEN NOT o.unique_offering THEN 'Oferta curricular ambígua.'
    WHEN o.required IS NULL OR cardinality(o.required)=0 THEN 'Modelo trimestral por configurar.'
    WHEN r.total IS NOT NULL AND (r.total<>r.students OR NOT r.all_visible) THEN 'Lista curricular por reconciliar ou fora do escopo.'
    ELSE NULL END AS motivo,
   CASE WHEN o.conclusao_id IS NOT NULL THEN o.alunos_concluidos::bigint WHEN r.all_visible AND r.total=r.students THEN r.total END AS alunos,
   CASE WHEN o.conclusao_id IS NOT NULL THEN o.alunos_concluidos::bigint*o.componentes_concluidos WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.expected END AS expected,
   CASE WHEN o.conclusao_id IS NOT NULL THEN NULL WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.missing END AS missing,
   CASE WHEN o.open_class AND r.all_visible AND r.total=r.students THEN x.components END AS componentes
  FROM offerings o LEFT JOIN roster_counts r ON r.id=o.id LEFT JOIN totals x ON x.id=o.id
 ), filtered AS MATERIALIZED (
  SELECT * FROM rows WHERE p_state='todos' OR estado=p_state
 ), page AS (
  SELECT * FROM filtered ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id LIMIT 50 OFFSET p_offset
 )
 SELECT jsonb_build_object('ok',true,'trimestre',term,'ano',year_number,'total',(SELECT count(*) FROM filtered),
   'summary',(SELECT jsonb_build_object('concluida',count(*) FILTER(WHERE estado='concluida'),'por_concluir',count(*) FILTER(WHERE estado='por_concluir'),
     'notas_pendentes',count(*) FILTER(WHERE estado='notas_pendentes'),'sem_alunos',count(*) FILTER(WHERE estado='sem_alunos'),'indisponivel',count(*) FILTER(WHERE estado='indisponivel')) FROM rows),
   'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY turma_nome NULLS LAST,disciplina_nome NULLS LAST,id) FROM page p),'[]'::jsonb))
 INTO result;
 RETURN result;
END $core$;
REVOKE ALL ON FUNCTION klasse_private.school_grade_progress_core_v1(uuid,uuid,uuid,text,text,integer,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_private.school_grade_progress_v1(p_school uuid,p_year uuid,p_period uuid,p_q text,p_state text,p_offset integer,p_teacher uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $read$
DECLARE a jsonb; role_name text;
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.klasse_institutional_membership_authority(p_school); role_name:=a->>'membership_role';
 IF a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR NOT coalesce(CASE WHEN role_name='diretor_pedagogico' THEN a->'capabilities' ? 'grades.read' AND klasse_private.pedagogical_grade_allowed(p_school,'grades.read')
 ELSE role_name IN ('admin_financeiro','admin','admin_escola','diretor','secretaria','admin_secretaria','admin_secretario','staff_admin') END,false)
 THEN RAISE EXCEPTION 'SCHOOL_GRADE_PROGRESS_DENIED' USING ERRCODE='42501'; END IF;
 RETURN klasse_private.school_grade_progress_core_v1(p_school,p_year,p_period,p_q,p_state,p_offset,p_teacher,
   NOT cc_security.is_enforced(p_school) OR cc_security.is_school_admin(p_school));
END $read$;
REVOKE ALL ON FUNCTION klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.school_grade_progress_v1(uuid,uuid,uuid,text,text,integer,uuid) TO authenticated;

CREATE TABLE public.grade_deadline_digest_gates (
  escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.notificacao_email_preferencias (
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  cadence text NOT NULL DEFAULT 'alerta_prazo'
    CHECK (cadence IN ('diario', 'semanal', 'alerta_prazo')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (escola_id, user_id)
);

CREATE TABLE public.grade_deadline_dispatch_log (
  idempotency_key text PRIMARY KEY,
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('email', 'notificacao_directores')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Só o job (service_role, padrão /api/jobs/*) lê/escreve; sem políticas
-- para authenticated/anon nesta etapa. UI de opt-in é trabalho seguinte
-- com as suas políticas próprias.
ALTER TABLE public.grade_deadline_digest_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificacao_email_preferencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grade_deadline_dispatch_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.grade_deadline_digest_gates,
  public.notificacao_email_preferencias,
  public.grade_deadline_dispatch_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.grade_deadline_digest_gates,
  public.notificacao_email_preferencias,
  public.grade_deadline_dispatch_log TO service_role;

-- Snapshot do job: escola gated apenas, agregado por professor, sem nomes
-- de alunos. Devolve NULL sem gate; {snapshot:null,...} sem ano/trimestre
-- canónico — sem facto, sem acção inventada.
CREATE FUNCTION public.grade_deadline_job_snapshot_v1(p_escola_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $job$
DECLARE
 v_year uuid; v_ano integer; v_period uuid; v_term integer; v_prazo timestamptz;
 v_first jsonb; v_total integer; v_items jsonb := '[]'::jsonb; v_page jsonb; v_offset integer := 0;
 v_snapshot jsonb; v_directores jsonb; v_professores jsonb; v_pendencias jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'GRADE_DEADLINE_JOB_DENIED' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.grade_deadline_digest_gates g
                WHERE g.escola_id=p_escola_id AND g.enabled) THEN
  RETURN NULL;
 END IF;

 SELECT y.id,y.ano INTO v_year,v_ano FROM public.anos_letivos y
 WHERE y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL;
 IF NOT FOUND OR (SELECT count(*) FROM public.anos_letivos y
   WHERE y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL) <> 1 THEN
  RETURN jsonb_build_object('snapshot',NULL,'directores','[]'::jsonb,'professores','[]'::jsonb,'pendencias','[]'::jsonb);
 END IF;

 -- Mesmo trimestre corrente do snapshot do Assist: último com
 -- data_inicio <= hoje (Luanda), senão o primeiro.
 SELECT p.id,p.numero,
   coalesce(p.trava_notas_em,
     CASE WHEN p.data_fim IS NULL THEN NULL
          ELSE ((p.data_fim+1)::timestamp AT TIME ZONE 'Africa/Luanda') END)
 INTO v_period,v_term,v_prazo
 FROM public.periodos_letivos p
 WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_year
   AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3
 ORDER BY (p.data_inicio IS NOT NULL AND p.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date) DESC,
          CASE WHEN p.data_inicio IS NOT NULL AND p.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date
               THEN p.numero END DESC,
          p.numero ASC
 LIMIT 1;
 IF NOT FOUND OR (SELECT count(*) FROM public.periodos_letivos p
   WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_year
     AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero=v_term) <> 1 THEN
  RETURN jsonb_build_object('snapshot',NULL,'directores','[]'::jsonb,'professores','[]'::jsonb,'pendencias','[]'::jsonb);
 END IF;

 v_first := klasse_private.school_grade_progress_core_v1(
   p_escola_id,v_year,v_period,'','todos',0,NULL,true);
 v_total := (v_first->>'total')::integer;

 IF v_total <= 2000 THEN
  LOOP
   v_page := CASE WHEN v_offset=0 THEN v_first ELSE
     klasse_private.school_grade_progress_core_v1(
       p_escola_id,v_year,v_period,'','todos',v_offset,NULL,true) END;
   IF (v_page->>'total')::integer IS DISTINCT FROM v_total
      OR v_page->'summary' IS DISTINCT FROM v_first->'summary' THEN
    RAISE EXCEPTION 'GRADE_DEADLINE_JOB_INCONSISTENT' USING ERRCODE='55000';
   END IF;
   v_items := v_items || coalesce(v_page->'items','[]'::jsonb);
   v_offset := v_offset + 50;
   EXIT WHEN v_offset >= v_total;
  END LOOP;
  IF jsonb_array_length(v_items) <> v_total THEN
   RAISE EXCEPTION 'GRADE_DEADLINE_JOB_INCONSISTENT' USING ERRCODE='55000';
  END IF;
 END IF;

 WITH rows AS (
  SELECT (item->>'professor_id')::uuid AS professor_id, item->>'estado' AS estado,
         item->>'turma_nome' AS turma_nome, item->>'disciplina_nome' AS disciplina_nome,
         coalesce((item->>'missing')::bigint,0) AS missing
  FROM jsonb_array_elements(v_items) item
 ), por_professor AS (
  SELECT professor_id,
    count(*) FILTER (WHERE estado IN ('concluida','por_concluir','notas_pendentes')) AS accionaveis,
    count(*) FILTER (WHERE estado IN ('por_concluir','notas_pendentes')) AS pendentes
  FROM rows WHERE professor_id IS NOT NULL GROUP BY professor_id
 )
 SELECT
  jsonb_build_object(
   'periodo_id',v_period,'trimestre',v_term,'ano',v_ano,
   'prazo_efectivo_em',CASE WHEN v_prazo IS NULL THEN NULL
     ELSE to_char(v_prazo AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
   'total',v_total,
   'concluidas',(v_first->'summary'->>'concluida')::integer,
   'por_concluir',(v_first->'summary'->>'por_concluir')::integer,
   'notas_pendentes',(v_first->'summary'->>'notas_pendentes')::integer,
   'sem_alunos',(v_first->'summary'->>'sem_alunos')::integer,
   'indisponivel',(v_first->'summary'->>'indisponivel')::integer,
   'professores_terminaram',CASE WHEN v_total>2000
     OR (v_first->'summary'->>'por_concluir')::integer
      + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN NULL
     ELSE (SELECT count(*) FROM por_professor WHERE pendentes=0 AND accionaveis>0) END,
   'professores_faltam',CASE WHEN v_total>2000 THEN NULL
     WHEN (v_first->'summary'->>'por_concluir')::integer
        + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN 0
     ELSE (SELECT count(*) FROM por_professor WHERE pendentes>0) END,
   'sem_professor',CASE WHEN v_total>2000
     OR (v_first->'summary'->>'por_concluir')::integer
      + (v_first->'summary'->>'notas_pendentes')::integer = 0 THEN NULL
     ELSE (SELECT CASE WHEN EXISTS (SELECT 1 FROM rows WHERE professor_id IS NULL) THEN 1 ELSE 0 END) END),
  coalesce((SELECT jsonb_agg(jsonb_build_object(
      'professor_id',r.professor_id,'turma_nome',r.turma_nome,
      'disciplina_nome',r.disciplina_nome,'notas_em_falta',r.missing,
      'lancar_url',NULL) ORDER BY r.turma_nome,r.disciplina_nome)
    FROM rows r WHERE r.professor_id IS NOT NULL
      AND r.estado IN ('por_concluir','notas_pendentes')),'[]'::jsonb)
 INTO v_snapshot,v_pendencias;

 SELECT coalesce(jsonb_agg(d ORDER BY d->>'user_id'),'[]'::jsonb) INTO v_directores FROM (
  SELECT DISTINCT jsonb_build_object('user_id',p.user_id,'email',u.email) AS d
  FROM public.profiles p
  JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola_id
    AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
  JOIN public.escolas e ON e.id=p_escola_id AND e.tenant_type='k12' AND e.status='ativa'
  LEFT JOIN auth.users u ON u.id=p.user_id AND u.deleted_at IS NULL
  WHERE p.escola_id=p_escola_id AND p.role::text IN ('diretor','diretor_pedagogico')
    AND p.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions s
                    WHERE s.school_id=p_escola_id AND s.user_id=p.user_id)
 ) s;

 SELECT coalesce(jsonb_agg(pr ORDER BY pr->>'professor_id'),'[]'::jsonb) INTO v_professores FROM (
  SELECT DISTINCT jsonb_build_object(
    'professor_id',prof.id,'user_id',prof.profile_id,'email',u.email) AS pr
  FROM jsonb_array_elements(v_pendencias) pend
  JOIN public.professores prof ON prof.id=(pend->>'professor_id')::uuid
    AND prof.escola_id=p_escola_id
  LEFT JOIN auth.users u ON u.id=prof.profile_id AND u.deleted_at IS NULL
 ) s;

 RETURN jsonb_build_object('snapshot',v_snapshot,'directores',v_directores,
   'professores',v_professores,'pendencias',v_pendencias);
END $job$;
REVOKE ALL ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grade_deadline_job_snapshot_v1(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_users_by_role(p_escola_id uuid, p_roles user_role[])
 RETURNS TABLE(user_id uuid, role user_role)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid:=auth.uid(); v_role text; v_role_count int; v_authority jsonb; v_rotation jsonb;
 v_targets text[]:=p_roles::text[];
 v_allowed constant text[]:=ARRAY['professor','secretaria','secretaria_financeiro','admin_secretaria','admin_secretario','admin_financeiro','admin','admin_escola','staff_admin','diretor','diretor_pedagogico','financeiro'];
BEGIN
 IF p_escola_id IS NULL OR coalesce(cardinality(v_targets),0)=0 OR array_position(v_targets,NULL) IS NOT NULL
 OR NOT v_targets <@ v_allowed THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
   IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR v_actor IS NULL
   OR NOT coalesce(public.klasse_auth_session_live(),false)
   OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   v_rotation:=public.klasse_password_rotation_status();
   IF v_rotation->>'required' IS DISTINCT FROM 'false' OR v_rotation->>'session_stale' IS DISTINCT FROM 'false'
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT min(eu.papel::text),count(DISTINCT eu.papel::text) INTO v_role,v_role_count FROM public.escola_users eu
   JOIN public.escolas e ON e.id=eu.escola_id AND e.tenant_type='k12' AND e.status='ativa'
   JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
   WHERE eu.user_id=v_actor AND eu.escola_id=p_escola_id AND eu.tenant_type='k12'
   AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=v_actor);
   IF v_role_count<>1 OR v_role IS NULL OR v_role NOT IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','diretor','diretor_pedagogico','secretaria','secretaria_financeiro','financeiro','professor')
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF v_role='diretor_pedagogico' THEN
     v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
     IF v_authority->>'user_id' IS DISTINCT FROM v_actor::text OR v_authority->>'membership_role' IS DISTINCT FROM v_role
     OR NOT v_targets <@ ARRAY['professor','admin','secretaria','diretor','diretor_pedagogico']::text[]
     OR ('professor'=ANY(v_targets) AND NOT coalesce((v_authority->'capabilities') ? 'teachers.read',false))
     THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   ELSIF v_role='professor' AND NOT v_targets <@ ARRAY['secretaria','secretaria_financeiro','admin_escola','admin_secretaria','admin_financeiro','admin','staff_admin','diretor']::text[]
   THEN RAISE EXCEPTION 'NOTIFICATION_RECIPIENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN QUERY
 SELECT DISTINCT p.user_id,p.role
 FROM public.profiles p
 JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola_id
   AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
 WHERE p.escola_id=p_escola_id AND p.role=ANY(p_roles) AND p.deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola_id AND s.user_id=p.user_id)
 AND (v_role IS DISTINCT FROM 'diretor_pedagogico' OR p.role::text<>'professor' OR EXISTS(
   SELECT 1 FROM public.professores pr JOIN public.turma_disciplinas td ON td.escola_id=pr.escola_id AND td.professor_id=pr.id
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ativo
   WHERE pr.profile_id=p.user_id AND pr.escola_id=p_escola_id AND cc_security.allowed_turma(p_escola_id,t.id,t.ano_letivo)
 ));
END $function$;

REVOKE ALL ON FUNCTION public.get_users_by_role(uuid,user_role[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_users_by_role(uuid,user_role[]) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.enqueue_outbox_event(p_escola_id uuid, p_topic text, p_payload jsonb, p_request_id uuid DEFAULT gen_random_uuid(), p_idempotency_key text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
  v_dedupe text;
  v_idempotency text;
begin if p_topic = 'school_welcome_email' or coalesce(p_idempotency_key,'') like 'school-welcome:%' then raise exception 'WELCOME_RESERVED_TOPIC' using errcode='42501'; end if;
  if p_topic = 'saas_billing_email' or coalesce(p_idempotency_key,'') like 'saas-billing:%' then raise exception 'SAAS_BILLING_RESERVED_TOPIC' using errcode='42501'; end if;
  if current_setting('role',true) IS DISTINCT FROM 'service_role'
     and not public.can_manage_school(p_escola_id) then
    raise exception 'sem permissão para escola %', p_escola_id;
  end if;

  v_dedupe := coalesce(p_idempotency_key, p_request_id::text);
  v_idempotency := coalesce(p_idempotency_key, p_topic || ':' || p_request_id::text);

  insert into public.outbox_events (escola_id, event_type, dedupe_key, idempotency_key, payload)
  values (
    p_escola_id,
    p_topic,
    v_dedupe,
    v_idempotency,
    p_payload
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select id
      into v_id
      from public.outbox_events
     where escola_id = p_escola_id
       and event_type = p_topic
       and dedupe_key = v_dedupe
     limit 1;
  end if;

  return v_id;
end;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
