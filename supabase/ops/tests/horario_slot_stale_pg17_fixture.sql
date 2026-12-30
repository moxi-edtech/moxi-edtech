-- Disposable PG17 fixture for horario_slot_stale_pt409_v1.
-- Predecessor bodies below are the exact installed production bodies
-- (flush_teacher_timetable_sync: production after #836, 21/12/2026 21:02 UTC)
-- (md5(btrim(prosrc)) guarded by the candidate); stubs only replace
-- authority/lock helpers outside this correction's scope.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth; CREATE SCHEMA internal; CREATE SCHEMA klasse_private; CREATE SCHEMA cc_security;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.fixture_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ativo boolean,arquivado_em timestamptz,ano text);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,session_id uuid,status_validacao text,status_fecho text,ano_letivo text,curso_id uuid,classe_id uuid);
CREATE TABLE public.horario_slots(id uuid PRIMARY KEY,escola_id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time,is_intervalo boolean DEFAULT false,retired_at timestamptz,predecessor_id uuid);
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,status text,updated_at timestamptz DEFAULT now(),updated_by uuid);
CREATE TABLE public.quadro_horarios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,disciplina_id uuid,professor_id uuid,sala_id uuid,slot_id uuid,versao_id uuid,aula_conjunta_turma_id uuid);
CREATE TABLE public.audit_logs(escola_id uuid,user_id uuid,actor_id uuid,portal text,acao text,tabela text,registro_id text,details jsonb,"before" jsonb,"after" jsonb);
CREATE TABLE internal.teacher_timetable_sync_queue(transaction_id bigint,escola_id uuid,turma_id uuid,disciplina_id uuid,
  joint_actor_id uuid,joint_intent jsonb,old_canonical uuid,old_legacy uuid,old_canonical_count integer,old_legacy_count integer,
  sync_source_version uuid,sync_actor_id uuid,sync_payload jsonb,sync_target_version uuid);
CREATE TABLE internal.fixture_owners(turma_id uuid,disciplina_id uuid,owner uuid);
-- class_timetable_proposals declara %ROWTYPE: a tabela tem de existir na compilacao.
CREATE TABLE public.horario_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,versao_id uuid,tipo text,payload jsonb,created_by uuid,created_at timestamptz DEFAULT now());
-- Tabelas consultadas pelo upsert de producao no caminho de republicacao (vazias salvo seed).
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,curso_curriculo_id uuid,ativo boolean DEFAULT true);
CREATE TABLE public.turma_disciplinas(escola_id uuid,turma_id uuid,curso_matriz_id uuid,professor_id uuid);
CREATE TABLE public.professores(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY,deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.escola_polos(escola_id uuid,ativo boolean);
CREATE TABLE public.substituicoes_professores(slot_id uuid);
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT false $$;
CREATE FUNCTION klasse_private.pedagogical_assignment_allowed(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT false $$;
CREATE FUNCTION public.horario_assert_writer(uuid) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public.horario_guard_row_lock(uuid) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('fixture.escola',true),'')::uuid $$;
CREATE FUNCTION public.pedagogical_timetable_slots_can_manage_v1(uuid) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT true $$;
CREATE FUNCTION public.log_horario_event(uuid,uuid,uuid,text,jsonb) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;
CREATE FUNCTION internal.teacher_timetable_owners(uuid,uuid,uuid)
RETURNS TABLE(canonical_count integer,canonical_owner uuid,legacy_count integer,legacy_owner uuid)
LANGUAGE sql STABLE AS $$ SELECT 1,owner,1,owner FROM internal.fixture_owners WHERE turma_id=$2 AND disciplina_id=$3 $$;
CREATE FUNCTION public.ensure_horario_versao(uuid,uuid,uuid,text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; BEGIN
  INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES($1,$2,'draft') RETURNING id INTO v; RETURN v; END $$;
CREATE FUNCTION public.publish_horario_versao(uuid,uuid,uuid) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.horario_versoes SET status='arquivada' WHERE escola_id=$1 AND turma_id=$2 AND status='publicada' AND id<>$3;
  UPDATE public.horario_versoes SET status='publicada' WHERE id=$3; RETURN $3; END $$;
CREATE OR REPLACE FUNCTION internal.horario_current_slot_id(p_school uuid, p_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 WITH RECURSIVE lineage AS (
  SELECT id,retired_at FROM public.horario_slots WHERE escola_id=p_school AND id=p_id
  UNION ALL SELECT h.id,h.retired_at FROM public.horario_slots h JOIN lineage l ON h.predecessor_id=l.id WHERE h.escola_id=p_school
 ) SELECT id FROM lineage WHERE retired_at IS NULL
$function$;

CREATE OR REPLACE FUNCTION internal.joint_same_clock_active_slot_v1(p_school uuid, p_slot uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE v_active uuid;
BEGIN
 SELECT n.id INTO v_active FROM public.horario_slots old
 JOIN public.horario_slots n ON n.escola_id=old.escola_id AND n.id=internal.horario_current_slot_id(p_school,p_slot)
 WHERE old.escola_id=p_school AND old.id=p_slot AND n.retired_at IS NULL
  AND NOT coalesce(old.is_intervalo,false) AND NOT coalesce(n.is_intervalo,false)
  AND (n.turno_id,n.dia_semana,n.inicio,n.fim)=(old.turno_id,old.dia_semana,old.inicio,old.fim);
 IF v_active IS NULL THEN RAISE EXCEPTION 'JOINT_REPAIR_TIME_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN v_active;
END $function$
;

CREATE OR REPLACE FUNCTION internal.horario_active_slot_reference_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.slot_id,NEW.escola_id,NEW.versao_id) IS NOT DISTINCT FROM
   (OLD.slot_id,OLD.escola_id,OLD.versao_id) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.horario_slots s WHERE s.escola_id=NEW.escola_id AND s.id=NEW.slot_id AND s.retired_at IS NULL)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_status text; v_rows int; v_published_id uuid; v_manual boolean:=false;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_manual:=klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'write');
    IF NOT v_manual AND NOT klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'upsert',p_items)
    THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  SELECT hv.status INTO v_status FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
    JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id AND a.ativo
   WHERE hv.id=p_versao_id AND hv.escola_id=p_escola_id AND hv.turma_id=p_turma_id
     AND t.status_validacao='ativo' FOR UPDATE OF hv;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF p_publish IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
  THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    -- First publication only: no overwrite of a previously edited draft.
    IF NOT v_manual AND (p_publish IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id))
      THEN RAISE EXCEPTION 'HORARIO_STALE: publicação inicial requer rascunho vazio' USING ERRCODE='PT409'; END IF;
    IF p_publish OR jsonb_array_length(p_items)>0 THEN PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,p_items); END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) i WHERE nullif(i->>'aula_conjunta_turma_id','') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.turmas t JOIN public.turmas ot ON ot.escola_id=t.escola_id AND ot.ano_letivo_id=t.ano_letivo_id
        AND ot.session_id=t.session_id AND ot.id=(i->>'aula_conjunta_turma_id')::uuid AND ot.id<>t.id
      JOIN public.horario_versoes ov ON ov.escola_id=ot.escola_id AND ov.turma_id=ot.id AND ov.status='publicada'
      JOIN public.quadro_horarios o ON o.escola_id=ot.escola_id AND o.turma_id=ot.id AND o.versao_id=ov.id
      JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id
      JOIN public.horario_slots s ON s.escola_id=t.escola_id AND s.id=(i->>'slot_id')::uuid
      WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.ano_letivo_id=t.session_id
        AND ot.status_validacao='ativo' AND ot.status_fecho='ABERTO'
        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
        AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,ot.id,ot.ano_letivo_id))
        AND o.disciplina_id=(i->>'disciplina_id')::uuid AND o.professor_id=(i->>'professor_id')::uuid
        AND o.sala_id IS NOT DISTINCT FROM nullif(i->>'sala_id','')::uuid
        AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
        AND NOT coalesce(s.is_intervalo,false) AND NOT coalesce(os.is_intervalo,false)
        AND EXISTS (SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
          JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
          WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=o.professor_id AND cm.disciplina_id=o.disciplina_id
            AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cc.status='published' AND cc.ano_letivo_id=t.ano_letivo_id)
    )
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: a aula conjunta já não corresponde à outra turma' USING ERRCODE='PT409'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios old
    JOIN public.horario_versoes ov ON ov.id=old.versao_id AND ov.escola_id=old.escola_id AND ov.turma_id=old.turma_id
    JOIN LATERAL jsonb_array_elements(p_items) i ON i->>'slot_id'=old.slot_id::text AND i->>'disciplina_id'=old.disciplina_id::text
    WHERE old.escola_id=p_escola_id AND old.turma_id=p_turma_id AND old.aula_conjunta_turma_id IS NOT NULL
      AND (ov.id=p_versao_id OR ov.status='publicada') AND NOT (i ? 'aula_conjunta_turma_id')
  ) THEN RAISE EXCEPTION 'HORARIO_STALE: volte a abrir o quadro para conservar a aula conjunta' USING ERRCODE='PT409'; END IF;
  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
    SELECT p_escola_id,p_turma_id,(item->>'disciplina_id')::uuid,NULLIF(item->>'professor_id','')::uuid,
           NULLIF(item->>'sala_id','')::uuid,(item->>'slot_id')::uuid,p_versao_id,NULLIF(item->>'aula_conjunta_turma_id','')::uuid FROM jsonb_array_elements(p_items) item;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'DRAFT_SAVE',
    jsonb_build_object('items',v_rows,'payload_hash',md5(p_items::text),'publish',p_publish));
  IF p_publish THEN v_published_id:=public.publish_horario_versao(p_escola_id,p_turma_id,p_versao_id); END IF;
  RETURN jsonb_build_object('ok',true,'versao_id',p_versao_id,'inserted',v_rows,'published_id',v_published_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean, p_only_unpublished boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF p_only_unpublished IS DISTINCT FROM true THEN RAISE EXCEPTION 'HORARIO_INVALID_CONTEXT' USING ERRCODE='22023'; END IF;
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id);
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
 PERFORM public.horario_guard_row_lock(p_escola_id);
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos a
   ON a.id=t.session_id AND a.escola_id=t.escola_id AND a.id=t.ano_letivo_id AND a.ano=t.ano_letivo
   WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
   AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
 THEN RAISE EXCEPTION 'HORARIO_STALE: turma indisponivel' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM public.horario_versoes hv WHERE hv.escola_id=p_escola_id
   AND hv.turma_id=p_turma_id AND hv.status='publicada')
 THEN RAISE EXCEPTION 'HORARIO_STALE: horario ja publicado' USING ERRCODE='40001'; END IF;
 RETURN public.upsert_quadro_horarios_versao_atomic(p_escola_id,p_turma_id,p_versao_id,p_items,p_publish);
END $function$;

CREATE OR REPLACE FUNCTION internal.flush_teacher_timetable_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_version uuid; v_new uuid; v_items jsonb; v_result jsonb; v_changed integer; v_resolved_slots integer;
  v_queued record; v_final record; v_reason text; v_subjects jsonb:='[]'::jsonb;
  v_map jsonb:='{}'::jsonb; v_previous uuid; v_rows integer; v_dp boolean; v_joint_intent boolean:=false; v_anchor uuid; v_year uuid; v_joint_draft uuid; v_snapshot jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id) THEN RETURN NULL; END IF;
  IF NEW.transaction_id<>txid_current() THEN RAISE EXCEPTION 'HORARIO_SYNC_TX_MISMATCH'; END IF;
  v_dp:=current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(NEW.escola_id);
  -- Only a confirmed, actor-bound first joint assignment enters this
  -- branch for the director. Ordinary teacher writes keep their old path.
  IF NOT v_dp THEN
    SELECT EXISTS (SELECT 1 FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
        AND x.joint_actor_id=auth.uid() AND x.joint_intent IS NOT NULL
        AND x.old_canonical IS NULL AND x.old_legacy IS NULL) INTO v_joint_intent;
    IF v_joint_intent THEN
      v_joint_intent:=coalesce(internal.joint_assignment_capabilities_v1(NEW.escola_id) ? 'schedules.sync_assignments',false);
      IF NOT v_joint_intent THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    END IF;
  END IF;
  IF v_dp OR v_joint_intent THEN
    SELECT t.ano_letivo_id INTO v_year FROM public.turmas t WHERE t.escola_id=NEW.escola_id AND t.id=NEW.turma_id;
    IF NOT coalesce((CASE WHEN v_dp THEN
        coalesce((public.klasse_institutional_membership_authority(NEW.escola_id)->'capabilities') ? 'schedules.sync_assignments',false)
        AND klasse_private.pedagogical_assignment_allowed(NEW.escola_id,NEW.turma_id,v_year)
      ELSE internal.joint_assignment_class_allowed_v1(NEW.escola_id,NEW.turma_id,v_year) END),false)
    THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||NEW.escola_id::text,0))
    THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='PT409'; END IF;
  ELSE
    PERFORM public.horario_assert_writer(NEW.escola_id);
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT hv.id INTO v_version FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id AND t.session_id=t.ano_letivo_id
    JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo
    WHERE hv.escola_id=NEW.escola_id AND hv.turma_id=NEW.turma_id AND hv.status='publicada' AND t.status_validacao='ativo' FOR UPDATE OF hv;
  -- First assignment and swap: update only the teacher cell in the working version.
  -- The regular deferred writer separately versions and validates the official schedule.
  IF v_dp OR v_joint_intent THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
        AND ((x.old_canonical IS NULL AND x.old_legacy IS NULL)
          OR (x.old_canonical IS NOT NULL AND x.old_canonical IS NOT DISTINCT FROM x.old_legacy))
      ORDER BY x.disciplina_id
    LOOP
      SELECT * INTO v_final FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_queued.disciplina_id);
      IF v_final.canonical_count<>1 OR v_final.canonical_owner IS NULL
         OR v_final.legacy_count<>1 OR v_final.canonical_owner IS DISTINCT FROM v_final.legacy_owner
      THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: vínculo docente divergente' USING ERRCODE='PT409'; END IF;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
        WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND hv.status='draft' AND q.professor_id IS NOT NULL AND q.professor_id IS DISTINCT FROM v_final.canonical_owner
          AND q.professor_id IS DISTINCT FROM v_queued.old_canonical
      ) THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: o rascunho já tem outro docente' USING ERRCODE='PT409'; END IF;
      UPDATE public.quadro_horarios q SET aula_conjunta_turma_id=(a.item->>'peer_turma_id')::uuid
      FROM jsonb_array_elements(v_queued.joint_intent) a(item)
      WHERE v_queued.joint_actor_id=auth.uid()
        AND a.item->>'versao'='draft' AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
        AND q.id=(a.item->>'item_id')::uuid AND q.professor_id IS NULL AND q.aula_conjunta_turma_id IS NULL;
      IF EXISTS (
        SELECT 1 FROM public.quadro_horarios q
        JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
        JOIN public.horario_slots qs ON qs.id=q.slot_id AND qs.escola_id=q.escola_id
        JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
        JOIN public.horario_versoes ov ON ov.id=other.versao_id AND ov.escola_id=other.escola_id AND ov.turma_id=other.turma_id
        JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
        JOIN public.turmas ot ON ot.id=other.turma_id AND ot.escola_id=other.escola_id AND ot.session_id=v_year AND ot.ano_letivo_id=v_year AND ot.status_validacao='ativo'
        WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND other.professor_id=v_final.canonical_owner
          AND (other.versao_id=q.versao_id OR (other.turma_id<>q.turma_id AND ov.status='publicada'))
          AND qs.dia_semana=os.dia_semana AND qs.inicio<os.fim AND os.inicio<qs.fim
          AND NOT coalesce((q.turma_id<>other.turma_id AND (q.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=q.turma_id
            OR (q.aula_conjunta_turma_id=other.aula_conjunta_turma_id
             AND q.aula_conjunta_turma_id NOT IN (q.turma_id,other.turma_id)
             AND internal.same_published_joint_anchor_v1(q.escola_id,v_year,q.aula_conjunta_turma_id,
                 q.disciplina_id,v_final.canonical_owner,q.sala_id,q.slot_id))) AND q.disciplina_id=other.disciplina_id AND v_final.canonical_owner IS NOT NULL AND v_final.canonical_owner=other.professor_id AND q.sala_id IS NOT DISTINCT FROM other.sala_id AND qs.dia_semana=os.dia_semana AND qs.inicio=os.inicio AND qs.fim=os.fim),false)
      ) THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT: professor ocupado no horário do rascunho' USING ERRCODE='PT409'; END IF;
      WITH changed AS (
        UPDATE public.quadro_horarios q SET professor_id=v_final.canonical_owner
        FROM public.horario_versoes hv
        WHERE q.versao_id=hv.id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status='draft'
          AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.disciplina_id=v_queued.disciplina_id
          AND (q.professor_id IS NULL OR q.professor_id=v_queued.old_canonical)
        RETURNING q.versao_id
      )
      UPDATE public.horario_versoes h SET updated_at=clock_timestamp(),updated_by=auth.uid()
      WHERE h.escola_id=NEW.escola_id AND h.turma_id=NEW.turma_id AND h.status='draft'
        AND h.id IN(SELECT versao_id FROM changed);
    END LOOP;
  END IF;
  -- The user explicitly confirmed joining and publishing the effective draft.
  -- The normal sync would otherwise re-publish the obsolete lesson times.
  IF (v_dp OR v_joint_intent) AND v_version IS NOT NULL AND EXISTS (
    SELECT 1 FROM internal.teacher_timetable_sync_queue x
    WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id
      AND x.joint_actor_id=auth.uid() AND x.joint_intent->0->>'publish_revision' IS NOT NULL
  ) THEN
    IF (SELECT count(*) FROM internal.teacher_timetable_sync_queue x WHERE x.transaction_id=NEW.transaction_id
        AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id)<>1
    THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409'; END IF;
    v_snapshot:=public.pedagogical_timetable_editor_v1(NEW.escola_id,NEW.turma_id,v_year);
    v_joint_draft:=(v_snapshot->>'draft_id')::uuid;
    IF v_joint_draft IS NULL OR v_snapshot->>'source_id' IS DISTINCT FROM v_joint_draft::text
       OR v_snapshot->>'official_id' IS DISTINCT FROM v_version::text
    THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_CHANGED' USING ERRCODE='PT409'; END IF;
    v_result:=public.upsert_quadro_horarios_versao_atomic(NEW.escola_id,NEW.turma_id,v_year,
      v_snapshot->>'revision',v_snapshot->'items',true);
    IF v_result->>'official_id' IS DISTINCT FROM v_joint_draft::text OR v_result->>'draft_id' IS NOT NULL
    THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_PERSISTED' USING ERRCODE='PT409'; END IF;
    DELETE FROM internal.teacher_timetable_sync_queue x
    WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id;
    RETURN NULL;
  END IF;
  IF v_version IS NOT NULL THEN
    FOR v_queued IN SELECT * FROM internal.teacher_timetable_sync_queue x
      WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id ORDER BY x.disciplina_id
    LOOP
      SELECT * INTO v_final FROM internal.teacher_timetable_owners(NEW.escola_id,NEW.turma_id,v_queued.disciplina_id);
      v_subjects:=v_subjects||jsonb_build_array(v_queued.disciplina_id);
      IF v_final.canonical_count<>1 OR v_final.legacy_count>1 OR v_final.canonical_owner IS DISTINCT FROM v_final.legacy_owner
      THEN v_reason:='HORARIO_DOCENTE_VINCULO_DIVERGENTE'; EXIT; END IF;
      -- Do not replace a third scheduled teacher. Only a previously
      -- concordant owner (or legacy-only/canonical-only same owner) is trusted.
      v_previous:=NULL;
      IF v_queued.old_canonical_count<=1 AND v_queued.old_legacy_count<=1
        AND (v_queued.old_canonical IS NULL OR v_queued.old_legacy IS NULL OR v_queued.old_canonical=v_queued.old_legacy)
      THEN v_previous:=coalesce(v_queued.old_canonical,v_queued.old_legacy); END IF;
      IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
        AND q.versao_id=v_version AND q.disciplina_id=v_queued.disciplina_id AND q.professor_id IS NOT NULL
        AND q.professor_id IS DISTINCT FROM v_final.canonical_owner AND q.professor_id IS DISTINCT FROM v_previous)
      THEN v_reason:='HORARIO_DOCENTE_DIVERGENTE'; EXIT; END IF;
      v_map:=v_map||jsonb_build_object(v_queued.disciplina_id::text,v_final.canonical_owner);
    END LOOP;
    IF v_reason IS NULL THEN
      SELECT count(*)::integer,count(*) FILTER(WHERE v_map ? q.disciplina_id::text AND q.professor_id IS DISTINCT FROM (v_map->>q.disciplina_id::text)::uuid)::integer,
        jsonb_agg(jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'sala_id',q.sala_id,'aula_conjunta_turma_id',coalesce((SELECT (a.item->>'peer_turma_id')::uuid
           FROM internal.teacher_timetable_sync_queue j CROSS JOIN LATERAL jsonb_array_elements(j.joint_intent) a(item)
           WHERE j.transaction_id=NEW.transaction_id AND j.joint_actor_id=auth.uid() AND j.escola_id=q.escola_id
             AND j.turma_id=q.turma_id AND j.disciplina_id=q.disciplina_id
             AND v_map ? q.disciplina_id::text
             AND a.item->>'versao'='publicada' AND q.id=(a.item->>'item_id')::uuid), q.aula_conjunta_turma_id),
          'professor_id',CASE WHEN v_map ? q.disciplina_id::text THEN (v_map->>q.disciplina_id::text)::uuid ELSE q.professor_id END) ORDER BY q.slot_id)
      INTO v_rows,v_changed,v_items
      FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=v_version;
      IF v_changed>0 THEN
        -- A teacher assignment is not an authorization to change lesson times.
        -- Resolve the entire outgoing board only when it is about to be written.
        BEGIN
          WITH resolved AS MATERIALIZED (
            SELECT x.item, CASE WHEN s.id IS NULL THEN NULL
              WHEN s.retired_at IS NULL THEN s.id
              ELSE internal.joint_same_clock_active_slot_v1(NEW.escola_id,s.id)
            END AS active_id
            FROM jsonb_array_elements(v_items) x(item)
            LEFT JOIN public.horario_slots s
              ON s.id=(x.item->>'slot_id')::uuid AND s.escola_id=NEW.escola_id
          )
          SELECT jsonb_agg(r.item || jsonb_build_object('slot_id',r.active_id) ORDER BY r.active_id),
                 count(DISTINCT r.active_id)
          INTO v_items,v_resolved_slots
          FROM resolved r;
        EXCEPTION WHEN SQLSTATE 'PT409' THEN
          IF SQLERRM <> 'JOINT_REPAIR_TIME_CHANGED' THEN RAISE; END IF;
          RAISE EXCEPTION 'HORARIO_SYNC_SLOT_UNRESOLVED' USING ERRCODE='PT409';
        END;
        IF v_resolved_slots <> v_rows THEN
          RAISE EXCEPTION 'HORARIO_SYNC_SLOT_UNRESOLVED' USING ERRCODE='PT409';
        END IF;

        BEGIN
          IF v_dp THEN
            -- Mark one existing private queue row as the in-flight canonical
            -- writer context. No authenticated table access or caller GUC.
            SELECT q.disciplina_id INTO STRICT v_anchor FROM internal.teacher_timetable_sync_queue q
              WHERE q.transaction_id=NEW.transaction_id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
              ORDER BY q.disciplina_id LIMIT 1;
            UPDATE internal.teacher_timetable_sync_queue SET sync_source_version=v_version,sync_actor_id=auth.uid(),sync_payload=v_items
              WHERE transaction_id=NEW.transaction_id AND escola_id=NEW.escola_id AND turma_id=NEW.turma_id AND disciplina_id=v_anchor;
          END IF;
          v_new:=public.ensure_horario_versao(NEW.escola_id,NEW.turma_id,NULL,'draft');
          IF v_dp THEN
            UPDATE internal.teacher_timetable_sync_queue SET sync_target_version=v_new
              WHERE transaction_id=NEW.transaction_id AND escola_id=NEW.escola_id AND turma_id=NEW.turma_id AND disciplina_id=v_anchor;
          END IF;
          v_result:=public.upsert_quadro_horarios_versao_atomic(NEW.escola_id,NEW.turma_id,v_new,v_items,true);
          IF (v_result->>'published_id')::uuid IS DISTINCT FROM v_new OR (v_result->>'inserted')::integer IS DISTINCT FROM v_rows
          THEN RAISE EXCEPTION 'HORARIO_SYNC_PUBLICATION_INCOMPLETE'; END IF;
        EXCEPTION WHEN check_violation THEN
          IF v_dp THEN
            IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|INVALID_CURRICULUM_OR_ASSIGNMENT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
            THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; ELSE RAISE; END IF;
          END IF;
          -- Only known policy failures are pending. Unexpected constraint
          -- failures must surface; never hide a broken DB behind a warning.
          IF SQLERRM ~ '^HORARIO_(CONFLICT|INVALID_YEAR_OR_SHIFT|INVALID_CURRICULUM_OR_SLOT|DOCENTE_DIVERGENTE|DOCENTE_VINCULO_DIVERGENTE|DOCENTE_CARGA_EXCEDIDA|DOCENTE_CARGA_INDEFINIDA|DOCENTE_SEM_CARGA)(:|$)'
          THEN v_reason:=split_part(SQLERRM,':',1); v_new:=NULL; ELSE RAISE; END IF;
        END;
      END IF;
    END IF;
    IF (v_dp OR v_joint_intent) AND v_reason IS NOT NULL THEN RAISE EXCEPTION 'HORARIO_SYNC_CONFLICT' USING ERRCODE='PT409'; END IF;
    IF v_reason IS NOT NULL OR v_new IS NOT NULL THEN
      INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details,before,after)
      VALUES(NEW.escola_id,auth.uid(),auth.uid(),'secretaria',
        CASE WHEN v_reason IS NULL THEN 'HORARIO_DOCENTE_SYNC' ELSE 'HORARIO_DOCENTE_SYNC_PENDING' END,
        'quadro_horarios',NEW.turma_id::text,
        jsonb_build_object('ano_lectivo_activo',true,'disciplinas',v_subjects,'reason',v_reason,'source_version',v_version,'new_version',v_new,'changed_slots',CASE WHEN v_reason IS NULL THEN v_changed ELSE 0 END),
        jsonb_build_object('version',v_version),jsonb_build_object('version',coalesce(v_new,v_version),'status',CASE WHEN v_reason IS NULL THEN 'synchronised' ELSE 'pending' END));
    END IF;
  END IF;
  DELETE FROM internal.teacher_timetable_sync_queue x
  WHERE x.transaction_id=NEW.transaction_id AND x.escola_id=NEW.escola_id AND x.turma_id=NEW.turma_id;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.horario_slots_save_revision_v1(p_school uuid, p_slots jsonb, p_previous jsonb DEFAULT NULL::jsonb, p_append boolean DEFAULT false, p_replace_days boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d record; c record; v record; v_id uuid; v_target uuid; v_dest uuid;
 v_rep record; v_lesson record; v_pending jsonb:='{}'; v_official uuid[]:='{}';
 v_remap jsonb:='{}'; v_progress boolean;
 v_before jsonb; v_next jsonb; v_patch jsonb; v_plan jsonb;
 v_map jsonb:='{}'; v_items jsonb:='[]'; v_affected uuid[]:='{}'; v_changed uuid[]:='{}';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL OR p_school IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
  OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
  RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF NOT coalesce(public.pedagogical_timetable_slots_can_manage_v1(p_school),false) THEN
  -- Reuse existing school roles, identity gate and pedagogical fence.
  PERFORM public.horario_assert_writer(p_school);
  IF NOT coalesce(public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','secretaria','diretor']),false)
    OR (klasse_private.is_pedagogical_principal() AND klasse_private.pedagogical_domain_restricted(p_school))
    OR cc_security.is_enforced(p_school)
  THEN RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'TEACHER_DURATION_RETRY' USING ERRCODE='40001'; END IF;
 -- Never wait for a concurrent publisher while holding the assignment lock.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 IF jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots)>500
   OR (p_previous IS NOT NULL AND (jsonb_typeof(p_previous) IS DISTINCT FROM 'array' OR jsonb_array_length(p_previous)>500))
   OR p_append IS NULL OR p_replace_days IS NULL OR (p_append AND (p_previous IS NOT NULL OR p_replace_days))
   OR (p_replace_days AND p_previous IS NULL) OR (jsonb_array_length(p_slots)=0 AND NOT p_replace_days)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid,escola_id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time)
    WHERE (x.escola_id IS NOT NULL AND x.escola_id<>p_school) OR x.turno_id IS NULL OR x.turno_id NOT IN ('matinal','tarde','noite')
    OR x.dia_semana IS NULL OR x.dia_semana NOT BETWEEN 1 AND 7 OR x.ordem IS NULL OR x.ordem NOT BETWEEN 1 AND 10000
    OR x.inicio IS NULL OR x.fim IS NULL OR x.inicio>=x.fim OR (p_append AND x.id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid) WHERE id IS NOT NULL GROUP BY id HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) x(id uuid,turno_id text,dia_semana integer)
    WHERE id IS NULL OR turno_id IS NULL OR turno_id NOT IN ('matinal','tarde','noite') OR dia_semana IS NULL OR dia_semana NOT BETWEEN 1 AND 7)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) x(id uuid) GROUP BY id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;
 -- Edits to existing IDs require the exact previous values, including for legacy partial payloads.
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid,turno_id text,dia_semana integer)
   WHERE x.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana integer)
     WHERE p.id=x.id AND p.turno_id=x.turno_id AND p.dia_semana=x.dia_semana))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana int,ordem int,inicio time,fim time,is_intervalo boolean)
   LEFT JOIN public.horario_slots h ON h.id=p.id AND h.escola_id=p_school AND h.retired_at IS NULL
   WHERE h.id IS NULL OR (h.turno_id,h.dia_semana,h.ordem,h.inicio,h.fim,coalesce(h.is_intervalo,false))
     IS DISTINCT FROM (p.turno_id,p.dia_semana,p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false)))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;

 FOR d IN SELECT DISTINCT x.turno_id,x.dia_semana FROM jsonb_to_recordset(p_slots||coalesce(p_previous,'[]')) x(turno_id text,dia_semana integer) ORDER BY 1,2 LOOP
  SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.ordem),'[]') INTO v_before FROM public.horario_slots h
   WHERE h.escola_id=p_school AND h.turno_id=d.turno_id AND h.dia_semana=d.dia_semana AND h.retired_at IS NULL;
  SELECT coalesce(jsonb_agg(e),'[]') INTO v_patch FROM jsonb_array_elements(p_slots) e
   WHERE e->>'turno_id'=d.turno_id AND (e->>'dia_semana')::integer=d.dia_semana;
  IF p_append AND jsonb_array_length(v_before)>0 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
  IF p_replace_days THEN
   IF (SELECT count(*) FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana integer)
      WHERE p.turno_id=d.turno_id AND p.dia_semana=d.dia_semana)<>jsonb_array_length(v_before)
   THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   v_next:=v_patch;
  ELSE
   SELECT coalesce(jsonb_agg(e),'[]')||v_patch INTO v_next FROM jsonb_array_elements(v_before) e
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_patch) n WHERE n->>'id'=e->>'id');
  END IF;
  v_plan:=internal.horario_slot_revision_plan_v1(p_school,d.turno_id,d.dia_semana,v_before,v_next);
  -- Retire the full set of changing records before inserting any replacement.
  UPDATE public.horario_slots h SET retired_at=clock_timestamp()
   WHERE h.escola_id=p_school AND h.retired_at IS NULL AND h.id IN
    (SELECT x.old_id FROM jsonb_to_recordset(v_plan) x(old_id uuid,action text) WHERE x.action IN ('replace','remove'));
  FOR c IN SELECT * FROM jsonb_to_recordset(v_plan) x(old_id uuid,action text,ordem integer,inicio time,fim time,is_intervalo boolean) LOOP
   v_id:=c.old_id;
   IF c.action IN ('replace','insert') THEN
    INSERT INTO public.horario_slots(escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo,predecessor_id)
     VALUES(p_school,d.turno_id,d.dia_semana,c.ordem,c.inicio,c.fim,c.is_intervalo,c.old_id) RETURNING id INTO v_id;
   ELSIF c.action='remove' THEN v_id:=NULL; END IF;
   IF c.old_id IS NOT NULL THEN v_map:=v_map||jsonb_build_object(c.old_id::text,v_id); END IF;
   IF c.action IN ('replace','remove') THEN v_changed:=array_append(v_changed,c.old_id); END IF;
   IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_to_recordset(v_patch) x(ordem int) WHERE x.ordem=c.ordem) THEN
    v_items:=v_items||(SELECT jsonb_build_array(to_jsonb(h)) FROM public.horario_slots h WHERE h.id=v_id);
   END IF;
  END LOOP;
 END LOOP;

 -- Plan per version. A legacy reservation of a break is a bad lesson
 -- pointer, not an identity shared by every class in that time slot.
 FOR v IN SELECT DISTINCT t.id AS turma_id,t.ano_letivo_id,t.ano_letivo,
     hv.id AS version_id,hv.status,hv.created_at
   FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id)
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
   WHERE q.escola_id=p_school AND q.slot_id=ANY(v_changed) AND hv.status IN ('draft','publicada')
    AND t.session_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   ORDER BY t.id,hv.status,hv.created_at,hv.id
 LOOP
   PERFORM 1 FROM public.anos_letivos WHERE id=v.ano_letivo_id AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   PERFORM 1 FROM public.turmas WHERE id=v.turma_id AND escola_id=p_school AND ano_letivo_id=v.ano_letivo_id
     AND session_id=v.ano_letivo_id AND status_validacao='ativo' AND status_fecho='ABERTO' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   IF NOT coalesce(cc_security.allowed_turma(p_school,v.turma_id,v.ano_letivo),false)
     OR (klasse_private.pedagogical_domain_restricted(p_school) AND NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,v.turma_id,v.ano_letivo_id),false))
   THEN RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF NOT v.turma_id=ANY(v_affected) THEN v_affected:=array_append(v_affected,v.turma_id); END IF;
   v_remap:='{}';
   FOR v_lesson IN SELECT q.*, old_slot.turno_id,old_slot.dia_semana,old_slot.inicio
    FROM public.quadro_horarios q
    JOIN public.horario_slots old_slot ON old_slot.id=q.slot_id AND old_slot.escola_id=q.escola_id
    JOIN public.horario_slots new_slot ON new_slot.id=(v_map->>q.slot_id::text)::uuid AND new_slot.escola_id=q.escola_id
    WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
      AND q.slot_id=ANY(v_changed) AND old_slot.is_intervalo AND new_slot.is_intervalo
    ORDER BY old_slot.dia_semana,old_slot.inicio,q.id
   LOOP
     -- Never silently reschedule a named resource or a shared lesson.
     IF v_lesson.professor_id IS NOT NULL OR v_lesson.sala_id IS NOT NULL OR v_lesson.aula_conjunta_turma_id IS NOT NULL
        OR EXISTS(SELECT 1 FROM public.quadro_horarios peer JOIN public.horario_versoes pv
          ON pv.id=peer.versao_id AND pv.escola_id=peer.escola_id AND pv.turma_id=peer.turma_id
          WHERE peer.escola_id=p_school AND pv.status IN ('draft','publicada') AND peer.aula_conjunta_turma_id=v.turma_id
            AND peer.disciplina_id=v_lesson.disciplina_id)
        OR EXISTS(SELECT 1 FROM internal.teacher_timetable_owners(p_school,v.turma_id,v_lesson.disciplina_id) x
          WHERE x.canonical_owner IS NOT NULL OR x.legacy_owner IS NOT NULL)
     THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514',
      DETAIL=jsonb_build_object('turma_id',v.turma_id,'disciplina_id',v_lesson.disciplina_id,'reason','resource_assigned')::text; END IF;
     SELECT slot.id INTO v_dest FROM public.horario_slots slot
      WHERE slot.escola_id=p_school AND slot.turno_id=v_lesson.turno_id AND slot.dia_semana=v_lesson.dia_semana
       AND slot.retired_at IS NULL AND NOT coalesce(slot.is_intervalo,false)
       AND NOT EXISTS(SELECT 1 FROM jsonb_each_text(v_remap) mapped WHERE mapped.value=slot.id::text)
       AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q
         JOIN public.horario_slots used ON used.escola_id=q.escola_id AND used.id=internal.horario_current_slot_id(p_school,q.slot_id)
         WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
          AND used.dia_semana=slot.dia_semana AND used.inicio<slot.fim AND slot.inicio<used.fim)
      ORDER BY abs(extract(epoch FROM (slot.inicio-v_lesson.inicio))),slot.inicio,slot.id LIMIT 1;
     IF v_dest IS NULL THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514',
      DETAIL=jsonb_build_object('turma_id',v.turma_id,'disciplina_id',v_lesson.disciplina_id,'reason','no_free_teaching_slot')::text; END IF;
     v_remap:=v_remap||jsonb_build_object(v_lesson.id::text,v_dest);
   END LOOP;
   IF v.status='draft' THEN
     UPDATE public.quadro_horarios q SET slot_id=coalesce((v_remap->>q.id::text)::uuid,(v_map->>q.slot_id::text)::uuid)
       WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id AND q.slot_id=ANY(v_changed);
   ELSE
     -- Do not publish or replace someone else's draft. Stage a private
     -- successor of the official under the same school lock.
     INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,v.turma_id,'draft') RETURNING id INTO v_target;
     INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
     SELECT q.escola_id,q.turma_id,q.disciplina_id,q.professor_id,q.sala_id,
       coalesce((v_remap->>q.id::text)::uuid,internal.horario_current_slot_id(p_school,q.slot_id)),v_target,q.aula_conjunta_turma_id
     FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id;
     v_official:=array_append(v_official,v.version_id);
     v_pending:=v_pending||jsonb_build_object(v.turma_id::text,v_target);
   END IF;
 END LOOP;
 -- The canonical publisher validates outgoing links on each new version.
 -- Also fence valid incoming links from an unchanged peer. If this class
 -- moves out from under that peer, an overlap check alone cannot detect it.
 IF EXISTS(
  WITH old_links AS (
   SELECT src.id AS src_id,src.turma_id AS src_turma,peer.turma_id AS peer_turma,src.disciplina_id,
     src.professor_id,src.sala_id,ss.dia_semana
   FROM public.quadro_horarios src
   JOIN public.horario_versoes sv ON (sv.id,sv.escola_id,sv.turma_id)=(src.versao_id,src.escola_id,src.turma_id) AND sv.status='publicada'
   JOIN public.horario_slots ss ON ss.id=src.slot_id AND ss.escola_id=src.escola_id
   JOIN public.quadro_horarios peer ON peer.escola_id=src.escola_id AND peer.turma_id=src.aula_conjunta_turma_id
    AND peer.disciplina_id=src.disciplina_id AND peer.professor_id=src.professor_id AND peer.sala_id IS NOT DISTINCT FROM src.sala_id
   JOIN public.horario_versoes pv ON (pv.id,pv.escola_id,pv.turma_id)=(peer.versao_id,peer.escola_id,peer.turma_id) AND pv.status='publicada'
   JOIN public.horario_slots ps ON ps.id=peer.slot_id AND ps.escola_id=peer.escola_id AND (ps.dia_semana,ps.inicio,ps.fim)=(ss.dia_semana,ss.inicio,ss.fim)
   WHERE src.escola_id=p_school AND NOT (v_pending ? src.turma_id::text) AND v_pending ? peer.turma_id::text
     AND peer.slot_id=ANY(v_changed)
  )
  SELECT 1 FROM old_links link
  WHERE EXISTS(SELECT 1 FROM public.quadro_horarios a
   JOIN public.horario_versoes av ON (av.id,av.escola_id,av.turma_id)=(a.versao_id,a.escola_id,a.turma_id) AND av.status='publicada'
   JOIN public.horario_slots sa ON sa.id=a.slot_id AND sa.escola_id=a.escola_id
   WHERE a.id=link.src_id AND a.escola_id=p_school AND a.turma_id=link.src_turma AND a.aula_conjunta_turma_id=link.peer_turma
     AND a.disciplina_id=link.disciplina_id AND a.professor_id=link.professor_id AND a.sala_id IS NOT DISTINCT FROM link.sala_id
     AND sa.dia_semana=link.dia_semana
     AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios b
       JOIN public.horario_slots sb ON sb.id=b.slot_id AND sb.escola_id=b.escola_id
       WHERE b.escola_id=p_school AND b.turma_id=link.peer_turma AND b.versao_id=(v_pending->>link.peer_turma::text)::uuid
         AND b.disciplina_id=a.disciplina_id AND b.professor_id=a.professor_id AND b.sala_id IS NOT DISTINCT FROM a.sala_id
         AND (sb.dia_semana,sb.inicio,sb.fim)=(sa.dia_semana,sa.inicio,sa.fim)))
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 -- A prospective cohort must be checked against itself, not against old
 -- times from another class in the same transaction. All changes roll back
 -- if any canonical publication rejects the proposed result.
 UPDATE public.horario_versoes SET status='arquivada',updated_at=now()
   WHERE escola_id=p_school AND id=ANY(v_official) AND status='publicada';
 WHILE v_pending<>'{}'::jsonb LOOP
   v_progress:=false;
   FOR v_rep IN SELECT key::uuid AS turma_id,value::uuid AS versao_id FROM jsonb_each_text(v_pending) ORDER BY key LOOP
     CONTINUE WHEN EXISTS(SELECT 1 FROM public.quadro_horarios q
       WHERE q.escola_id=p_school AND q.turma_id=v_rep.turma_id AND q.versao_id=v_rep.versao_id
         AND v_pending ? q.aula_conjunta_turma_id::text);
     PERFORM public.publish_horario_versao(p_school,v_rep.turma_id,v_rep.versao_id);
     v_pending:=v_pending-v_rep.turma_id::text;
     v_progress:=true;
   END LOOP;
   IF NOT v_progress THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 END LOOP;
 -- Validate the proposed effective timetable, not a mixture of previous official
 -- UUIDs and newly generated IDs. The existing publication guard still applies.
 IF EXISTS(
 WITH versions AS (
  SELECT DISTINCT ON (hv.turma_id) hv.id,hv.turma_id
  FROM public.horario_versoes hv JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
  WHERE hv.escola_id=p_school AND hv.status IN ('draft','publicada') AND t.session_id=y.id AND t.status_validacao='ativo'
  ORDER BY hv.turma_id,(hv.status='draft') DESC,hv.created_at DESC,hv.id
 ), lessons AS (
 SELECT q.*,s.dia_semana,s.inicio,s.fim FROM versions effective_version JOIN public.quadro_horarios q ON q.versao_id=effective_version.id AND q.turma_id=effective_version.turma_id
 JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id WHERE q.escola_id=p_school
 )
 SELECT 1 FROM lessons a JOIN lessons b ON b.id<>a.id AND a.dia_semana=b.dia_semana AND a.inicio<b.fim AND b.inicio<a.fim
 WHERE a.turma_id=ANY(v_affected) AND a.slot_id IN
   (SELECT (v_map->>x::text)::uuid FROM unnest(v_changed) x)
 AND (a.turma_id=b.turma_id OR (a.professor_id IS NOT NULL AND a.professor_id=b.professor_id) OR (a.sala_id IS NOT NULL AND a.sala_id=b.sala_id))
 AND NOT coalesce((a.turma_id<>b.turma_id AND (a.aula_conjunta_turma_id=b.turma_id OR b.aula_conjunta_turma_id=a.turma_id)
   AND a.disciplina_id=b.disciplina_id AND a.professor_id IS NOT NULL AND a.professor_id=b.professor_id
   AND a.sala_id IS NOT DISTINCT FROM b.sala_id AND a.inicio=b.inicio AND a.fim=b.fim),false)
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 -- Retirement alone changes the duration input even if no replacement was inserted.
 FOR d IN SELECT DISTINCT turno_id FROM public.horario_slots WHERE escola_id=p_school AND id=ANY(v_changed) LOOP
   PERFORM internal.assert_teacher_duration_load(p_school,NULL,d.turno_id);
 END LOOP;
 RETURN jsonb_build_object('items',v_items,'slot_id_map',v_map,'affected_turmas',to_jsonb(v_affected));
END $function$;

CREATE OR REPLACE FUNCTION internal.horario_publish_selected_revision_v1(p_school uuid, p_slots jsonb, p_previous jsonb DEFAULT NULL::jsonb, p_append boolean DEFAULT false, p_replace_days boolean DEFAULT false, p_approved jsonb DEFAULT '[]'::jsonb, p_assignment jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE d record; c record; v record; v_id uuid; v_target uuid; v_dest uuid;
 v_rep record; v_lesson record; v_pending jsonb:='{}'; v_official uuid[]:='{}';
 v_remap jsonb:='{}'; v_progress boolean;
 v_before jsonb; v_next jsonb; v_patch jsonb; v_plan jsonb;
 v_map jsonb:='{}'; v_items jsonb:='[]'; v_affected uuid[]:='{}'; v_changed uuid[]:='{}';
 v_pick record; v_seen uuid[]:='{}'; a_pick record; a_draft uuid; a_subject uuid; a_staff jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL OR p_school IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
  OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN
  RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF NOT coalesce(public.pedagogical_timetable_slots_can_manage_v1(p_school),false) THEN
  -- Reuse existing school roles, identity gate and pedagogical fence.
  PERFORM public.horario_assert_writer(p_school);
  IF NOT coalesce(public.user_has_role_in_school(p_school,ARRAY['admin','admin_escola','secretaria','diretor']),false)
    OR (klasse_private.is_pedagogical_principal() AND klasse_private.pedagogical_domain_restricted(p_school))
    OR cc_security.is_enforced(p_school)
  THEN RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 THEN RAISE EXCEPTION 'TEACHER_DURATION_RETRY' USING ERRCODE='40001'; END IF;
 -- Never wait for a concurrent publisher while holding the assignment lock.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 IF jsonb_typeof(p_approved) IS DISTINCT FROM 'array' OR jsonb_array_length(p_approved)>20
 THEN RAISE EXCEPTION 'HORARIO_COMBINED_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_approved)>0 AND NOT coalesce(public.pedagogical_timetable_slots_can_manage_v1(p_school),false)
 AND NOT (
   (public.klasse_institutional_membership_authority(p_school)->>'membership_role')='diretor'
   AND coalesce(internal.joint_assignment_capabilities_v1(p_school)?&ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
   AND NOT cc_security.is_enforced(p_school)
   AND NOT EXISTS (SELECT 1 FROM public.escola_polos pol WHERE pol.escola_id=p_school AND pol.ativo IS TRUE)
 ) IS TRUE
 THEN RAISE EXCEPTION 'HORARIO_COMBINED_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF EXISTS(
   SELECT 1 FROM jsonb_to_recordset(p_approved) x(turma_id uuid,official_id uuid,draft_id uuid,expected_revision text,publicar uuid[],retirar uuid[])
   WHERE x.turma_id IS NULL OR x.official_id IS NULL OR x.draft_id IS NULL
     OR x.expected_revision IS NULL OR x.expected_revision !~ '^[a-f0-9]{32}$'
     OR x.publicar IS NULL OR x.retirar IS NULL OR cardinality(x.publicar)+cardinality(x.retirar) NOT BETWEEN 1 AND 100
     OR array_position(x.publicar,NULL) IS NOT NULL OR array_position(x.retirar,NULL) IS NOT NULL
     OR cardinality(x.publicar)<>(SELECT count(DISTINCT i) FROM unnest(x.publicar) u(i))
     OR cardinality(x.retirar)<>(SELECT count(DISTINCT i) FROM unnest(x.retirar) u(i)))
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_approved) x(turma_id uuid) GROUP BY x.turma_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'HORARIO_COMBINED_INVALID' USING ERRCODE='22023'; END IF;
 -- Validate the exact display revision before slot edits or content copying.
 FOR v_pick IN SELECT x.*,t.ano_letivo_id FROM jsonb_to_recordset(p_approved)
   x(turma_id uuid,official_id uuid,draft_id uuid,expected_revision text)
   LEFT JOIN public.turmas t ON t.id=x.turma_id AND t.escola_id=p_school ORDER BY x.turma_id LOOP
   IF v_pick.ano_letivo_id IS NULL OR NOT internal.joint_assignment_class_allowed_v1(p_school,v_pick.turma_id,v_pick.ano_letivo_id)
   THEN RAISE EXCEPTION 'HORARIO_COMBINED_FORBIDDEN' USING ERRCODE='42501'; END IF;
   v_plan:=public.pedagogical_timetable_editor_v1(p_school,v_pick.turma_id,v_pick.ano_letivo_id);
   IF (v_plan->>'revision',v_plan->>'official_id',v_plan->>'draft_id') IS DISTINCT FROM
      (v_pick.expected_revision,v_pick.official_id::text,v_pick.draft_id::text)
   THEN RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='40001'; END IF;
 END LOOP;
 IF jsonb_typeof(p_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(p_slots)>500
   OR (p_previous IS NOT NULL AND (jsonb_typeof(p_previous) IS DISTINCT FROM 'array' OR jsonb_array_length(p_previous)>500))
   OR p_append IS NULL OR p_replace_days IS NULL OR (p_append AND (p_previous IS NOT NULL OR p_replace_days))
   OR (p_replace_days AND p_previous IS NULL) OR (jsonb_array_length(p_slots)=0 AND NOT p_replace_days)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid,escola_id uuid,turno_id text,dia_semana integer,ordem integer,inicio time,fim time)
    WHERE (x.escola_id IS NOT NULL AND x.escola_id<>p_school) OR x.turno_id IS NULL OR x.turno_id NOT IN ('matinal','tarde','noite')
    OR x.dia_semana IS NULL OR x.dia_semana NOT BETWEEN 1 AND 7 OR x.ordem IS NULL OR x.ordem NOT BETWEEN 1 AND 10000
    OR x.inicio IS NULL OR x.fim IS NULL OR x.inicio>=x.fim OR (p_append AND x.id IS NOT NULL))
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid) WHERE id IS NOT NULL GROUP BY id HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) x(id uuid,turno_id text,dia_semana integer)
    WHERE id IS NULL OR turno_id IS NULL OR turno_id NOT IN ('matinal','tarde','noite') OR dia_semana IS NULL OR dia_semana NOT BETWEEN 1 AND 7)
 OR EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) x(id uuid) GROUP BY id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;
 -- Edits to existing IDs require the exact previous values, including for legacy partial payloads.
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_slots) x(id uuid,turno_id text,dia_semana integer)
   WHERE x.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana integer)
     WHERE p.id=x.id AND p.turno_id=x.turno_id AND p.dia_semana=x.dia_semana))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana int,ordem int,inicio time,fim time,is_intervalo boolean)
   LEFT JOIN public.horario_slots h ON h.id=p.id AND h.escola_id=p_school AND h.retired_at IS NULL
   WHERE h.id IS NULL OR (h.turno_id,h.dia_semana,h.ordem,h.inicio,h.fim,coalesce(h.is_intervalo,false))
     IS DISTINCT FROM (p.turno_id,p.dia_semana,p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false)))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;

 FOR d IN SELECT DISTINCT x.turno_id,x.dia_semana FROM jsonb_to_recordset(p_slots||coalesce(p_previous,'[]')) x(turno_id text,dia_semana integer) ORDER BY 1,2 LOOP
  SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.ordem),'[]') INTO v_before FROM public.horario_slots h
   WHERE h.escola_id=p_school AND h.turno_id=d.turno_id AND h.dia_semana=d.dia_semana AND h.retired_at IS NULL;
  SELECT coalesce(jsonb_agg(e),'[]') INTO v_patch FROM jsonb_array_elements(p_slots) e
   WHERE e->>'turno_id'=d.turno_id AND (e->>'dia_semana')::integer=d.dia_semana;
  IF p_append AND jsonb_array_length(v_before)>0 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
  IF p_replace_days THEN
   IF (SELECT count(*) FROM jsonb_to_recordset(coalesce(p_previous,'[]')) p(id uuid,turno_id text,dia_semana integer)
      WHERE p.turno_id=d.turno_id AND p.dia_semana=d.dia_semana)<>jsonb_array_length(v_before)
   THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   v_next:=v_patch;
  ELSE
   SELECT coalesce(jsonb_agg(e),'[]')||v_patch INTO v_next FROM jsonb_array_elements(v_before) e
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_patch) n WHERE n->>'id'=e->>'id');
  END IF;
  v_plan:=internal.horario_slot_revision_plan_v1(p_school,d.turno_id,d.dia_semana,v_before,v_next);
  -- Retire the full set of changing records before inserting any replacement.
  UPDATE public.horario_slots h SET retired_at=clock_timestamp()
   WHERE h.escola_id=p_school AND h.retired_at IS NULL AND h.id IN
    (SELECT x.old_id FROM jsonb_to_recordset(v_plan) x(old_id uuid,action text) WHERE x.action IN ('replace','remove'));
  FOR c IN SELECT * FROM jsonb_to_recordset(v_plan) x(old_id uuid,action text,ordem integer,inicio time,fim time,is_intervalo boolean) LOOP
   v_id:=c.old_id;
   IF c.action IN ('replace','insert') THEN
    INSERT INTO public.horario_slots(escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo,predecessor_id)
     VALUES(p_school,d.turno_id,d.dia_semana,c.ordem,c.inicio,c.fim,c.is_intervalo,c.old_id) RETURNING id INTO v_id;
   ELSIF c.action='remove' THEN v_id:=NULL; END IF;
   IF c.old_id IS NOT NULL THEN v_map:=v_map||jsonb_build_object(c.old_id::text,v_id); END IF;
   IF c.action IN ('replace','remove') THEN v_changed:=array_append(v_changed,c.old_id); END IF;
   IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_to_recordset(v_patch) x(ordem int) WHERE x.ordem=c.ordem) THEN
    v_items:=v_items||(SELECT jsonb_build_array(to_jsonb(h)) FROM public.horario_slots h WHERE h.id=v_id);
   END IF;
  END LOOP;
 END LOOP;

 -- Plan per version. A legacy reservation of a break is a bad lesson
 -- pointer, not an identity shared by every class in that time slot.
 FOR v IN SELECT DISTINCT t.id AS turma_id,t.ano_letivo_id,t.ano_letivo,
     hv.id AS version_id,hv.status,hv.created_at
   FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
   JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id)
   JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
   WHERE q.escola_id=p_school AND hv.status IN ('draft','publicada')
    AND (q.slot_id=ANY(v_changed) OR hv.status='publicada'
      AND EXISTS(SELECT 1 FROM jsonb_to_recordset(p_approved) plan(turma_id uuid,official_id uuid)
                 WHERE plan.turma_id=t.id AND plan.official_id=hv.id))
    AND t.session_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   ORDER BY t.id,hv.status,hv.created_at,hv.id
 LOOP
   PERFORM 1 FROM public.anos_letivos WHERE id=v.ano_letivo_id AND escola_id=p_school AND ativo AND arquivado_em IS NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   PERFORM 1 FROM public.turmas WHERE id=v.turma_id AND escola_id=p_school AND ano_letivo_id=v.ano_letivo_id
     AND session_id=v.ano_letivo_id AND status_validacao='ativo' AND status_fecho='ABERTO' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;
   IF NOT coalesce(cc_security.allowed_turma(p_school,v.turma_id,v.ano_letivo),false)
     OR (klasse_private.pedagogical_domain_restricted(p_school) AND NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,v.turma_id,v.ano_letivo_id),false))
   THEN RAISE EXCEPTION 'HORARIO_REVISION_FORBIDDEN' USING ERRCODE='42501'; END IF;
   IF NOT v.turma_id=ANY(v_affected) THEN v_affected:=array_append(v_affected,v.turma_id); END IF;
   v_remap:='{}';
   FOR v_lesson IN SELECT q.*, old_slot.turno_id,old_slot.dia_semana,old_slot.inicio
    FROM public.quadro_horarios q
    JOIN public.horario_slots old_slot ON old_slot.id=q.slot_id AND old_slot.escola_id=q.escola_id
    JOIN public.horario_slots new_slot ON new_slot.id=(v_map->>q.slot_id::text)::uuid AND new_slot.escola_id=q.escola_id
    WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
      AND q.slot_id=ANY(v_changed) AND old_slot.is_intervalo AND new_slot.is_intervalo
    ORDER BY old_slot.dia_semana,old_slot.inicio,q.id
   LOOP
     -- Never silently reschedule a named resource or a shared lesson.
     IF v_lesson.professor_id IS NOT NULL OR v_lesson.sala_id IS NOT NULL OR v_lesson.aula_conjunta_turma_id IS NOT NULL
        OR EXISTS(SELECT 1 FROM public.quadro_horarios peer JOIN public.horario_versoes pv
          ON pv.id=peer.versao_id AND pv.escola_id=peer.escola_id AND pv.turma_id=peer.turma_id
          WHERE peer.escola_id=p_school AND pv.status IN ('draft','publicada') AND peer.aula_conjunta_turma_id=v.turma_id
            AND peer.disciplina_id=v_lesson.disciplina_id)
        OR EXISTS(SELECT 1 FROM internal.teacher_timetable_owners(p_school,v.turma_id,v_lesson.disciplina_id) x
          WHERE x.canonical_owner IS NOT NULL OR x.legacy_owner IS NOT NULL)
     THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514',
      DETAIL=jsonb_build_object('turma_id',v.turma_id,'disciplina_id',v_lesson.disciplina_id,'reason','resource_assigned')::text; END IF;
     SELECT slot.id INTO v_dest FROM public.horario_slots slot
      WHERE slot.escola_id=p_school AND slot.turno_id=v_lesson.turno_id AND slot.dia_semana=v_lesson.dia_semana
       AND slot.retired_at IS NULL AND NOT coalesce(slot.is_intervalo,false)
       AND NOT EXISTS(SELECT 1 FROM jsonb_each_text(v_remap) mapped WHERE mapped.value=slot.id::text)
       AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q
         JOIN public.horario_slots used ON used.escola_id=q.escola_id AND used.id=internal.horario_current_slot_id(p_school,q.slot_id)
         WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
          AND used.dia_semana=slot.dia_semana AND used.inicio<slot.fim AND slot.inicio<used.fim)
      ORDER BY abs(extract(epoch FROM (slot.inicio-v_lesson.inicio))),slot.inicio,slot.id LIMIT 1;
     IF v_dest IS NULL THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514',
      DETAIL=jsonb_build_object('turma_id',v.turma_id,'disciplina_id',v_lesson.disciplina_id,'reason','no_free_teaching_slot')::text; END IF;
     v_remap:=v_remap||jsonb_build_object(v_lesson.id::text,v_dest);
   END LOOP;
   IF v.status='draft' THEN
     UPDATE public.quadro_horarios q SET slot_id=coalesce((v_remap->>q.id::text)::uuid,(v_map->>q.slot_id::text)::uuid)
       WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id AND q.slot_id=ANY(v_changed);
   ELSE
     -- Do not publish or replace someone else's draft. Stage a private
     -- successor of the official under the same school lock.
     SELECT * INTO v_pick FROM jsonb_to_recordset(p_approved)
         x(turma_id uuid,official_id uuid,draft_id uuid,publicar uuid[],retirar uuid[])
         WHERE x.turma_id=v.turma_id AND x.official_id=v.version_id;
     IF FOUND THEN
       IF (SELECT count(*) FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=v.turma_id
         AND q.versao_id=v.version_id AND q.id=ANY(v_pick.retirar))<>cardinality(v_pick.retirar)
       OR (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes hv
           ON (hv.id,hv.escola_id,hv.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND hv.status='draft'
         WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v_pick.draft_id AND q.id=ANY(v_pick.publicar))
           <>cardinality(v_pick.publicar)
       THEN RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='40001'; END IF;
       v_seen:=array_append(v_seen,v.turma_id);
     END IF;
     INSERT INTO public.horario_versoes(escola_id,turma_id,status) VALUES(p_school,v.turma_id,'draft') RETURNING id INTO v_target;
     INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
     SELECT q.escola_id,q.turma_id,q.disciplina_id,q.professor_id,q.sala_id,
       coalesce((v_remap->>q.id::text)::uuid,internal.horario_current_slot_id(p_school,q.slot_id)),v_target,q.aula_conjunta_turma_id
     FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.version_id
       AND NOT(q.id=ANY(coalesce(v_pick.retirar,'{}'::uuid[])));
     IF v_pick.turma_id IS NOT NULL THEN
       INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
       SELECT q.escola_id,q.turma_id,q.disciplina_id,q.professor_id,q.sala_id,
         internal.horario_current_slot_id(p_school,q.slot_id),v_target,q.aula_conjunta_turma_id
       FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=v.turma_id
         AND q.versao_id=v_pick.draft_id AND q.id=ANY(v_pick.publicar);
     END IF;
     v_official:=array_append(v_official,v.version_id);
     v_pending:=v_pending||jsonb_build_object(v.turma_id::text,v_target);
   END IF;
 END LOOP;
 IF cardinality(v_seen)<>jsonb_array_length(p_approved)
 THEN RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='40001'; END IF;

 IF p_assignment IS NOT NULL THEN
   IF jsonb_typeof(p_assignment) IS DISTINCT FROM 'object'
   THEN RAISE EXCEPTION 'HORARIO_COMBINED_INVALID' USING ERRCODE='22023'; END IF;
   SELECT * INTO STRICT a_pick FROM jsonb_to_record(p_assignment)
     x(turma_id uuid,peer_id uuid,year_id uuid,matrix_id uuid,professor_id uuid);
   IF NOT coalesce(internal.joint_assignment_capabilities_v1(p_school) ?&
     ARRAY['teachers.assign','schedules.manage','schedules.sync_assignments'],false)
    OR a_pick.turma_id IS NULL OR a_pick.peer_id IS NULL OR a_pick.turma_id=a_pick.peer_id
    OR a_pick.year_id IS NULL OR a_pick.matrix_id IS NULL OR a_pick.professor_id IS NULL
    OR NOT (v_pending ? a_pick.turma_id::text) OR NOT(v_pending ? a_pick.peer_id::text)
    OR NOT internal.joint_assignment_class_allowed_v1(p_school,a_pick.turma_id,a_pick.year_id)
    OR NOT internal.joint_assignment_class_allowed_v1(p_school,a_pick.peer_id,a_pick.year_id)
   THEN RAISE EXCEPTION 'HORARIO_COMBINED_FORBIDDEN' USING ERRCODE='42501'; END IF;
   SELECT cm.disciplina_id,x.draft_id INTO a_subject,a_draft
    FROM public.curso_matriz cm JOIN public.turma_disciplinas td
      ON td.curso_matriz_id=cm.id AND td.escola_id=cm.escola_id AND td.turma_id=a_pick.turma_id AND td.professor_id IS NULL
    JOIN jsonb_to_recordset(p_approved) x(turma_id uuid,draft_id uuid) ON x.turma_id=td.turma_id
    WHERE cm.escola_id=p_school AND cm.id=a_pick.matrix_id AND cm.ativo;
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='40001'; END IF;
   UPDATE public.quadro_horarios SET professor_id=a_pick.professor_id,aula_conjunta_turma_id=a_pick.peer_id
     WHERE escola_id=p_school AND turma_id=a_pick.turma_id AND disciplina_id=a_subject
       AND versao_id IN (a_draft,(v_pending->>a_pick.turma_id::text)::uuid);
   IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='40001'; END IF;
   SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
   a_staff:=internal.apply_joint_teacher_assignment_v1(p_school,a_pick.turma_id,a_pick.year_id,a_pick.matrix_id,a_pick.professor_id);
   IF (public.klasse_institutional_membership_authority(p_school)->>'membership_role')='diretor' THEN
      UPDATE internal.teacher_timetable_sync_queue j SET joint_intent='[]'::jsonb,joint_actor_id=auth.uid()
      WHERE j.transaction_id=txid_current() AND j.escola_id=p_school AND j.turma_id=a_pick.turma_id AND j.disciplina_id=a_subject
        AND j.old_canonical IS NULL AND j.old_legacy IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'JOINT_ASSIGNMENT_NOT_QUEUED' USING ERRCODE='PT409'; END IF;
   END IF;
 END IF;
 -- The canonical publisher validates outgoing links on each new version.
 -- Also fence valid incoming links from an unchanged peer. If this class
 -- moves out from under that peer, an overlap check alone cannot detect it.
 IF EXISTS(
  WITH old_links AS (
   SELECT src.id AS src_id,src.turma_id AS src_turma,peer.turma_id AS peer_turma,src.disciplina_id,
     src.professor_id,src.sala_id,ss.dia_semana
   FROM public.quadro_horarios src
   JOIN public.horario_versoes sv ON (sv.id,sv.escola_id,sv.turma_id)=(src.versao_id,src.escola_id,src.turma_id) AND sv.status='publicada'
   JOIN public.horario_slots ss ON ss.id=src.slot_id AND ss.escola_id=src.escola_id
   JOIN public.quadro_horarios peer ON peer.escola_id=src.escola_id AND peer.turma_id=src.aula_conjunta_turma_id
    AND peer.disciplina_id=src.disciplina_id AND peer.professor_id=src.professor_id AND peer.sala_id IS NOT DISTINCT FROM src.sala_id
   JOIN public.horario_versoes pv ON (pv.id,pv.escola_id,pv.turma_id)=(peer.versao_id,peer.escola_id,peer.turma_id) AND pv.status='publicada'
   JOIN public.horario_slots ps ON ps.id=peer.slot_id AND ps.escola_id=peer.escola_id AND (ps.dia_semana,ps.inicio,ps.fim)=(ss.dia_semana,ss.inicio,ss.fim)
   WHERE src.escola_id=p_school AND NOT (v_pending ? src.turma_id::text) AND v_pending ? peer.turma_id::text
     AND peer.slot_id=ANY(v_changed)
  )
  SELECT 1 FROM old_links link
  WHERE EXISTS(SELECT 1 FROM public.quadro_horarios a
   JOIN public.horario_versoes av ON (av.id,av.escola_id,av.turma_id)=(a.versao_id,a.escola_id,a.turma_id) AND av.status='publicada'
   JOIN public.horario_slots sa ON sa.id=a.slot_id AND sa.escola_id=a.escola_id
   WHERE a.id=link.src_id AND a.escola_id=p_school AND a.turma_id=link.src_turma AND a.aula_conjunta_turma_id=link.peer_turma
     AND a.disciplina_id=link.disciplina_id AND a.professor_id=link.professor_id AND a.sala_id IS NOT DISTINCT FROM link.sala_id
     AND sa.dia_semana=link.dia_semana
     AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios b
       JOIN public.horario_slots sb ON sb.id=b.slot_id AND sb.escola_id=b.escola_id
       WHERE b.escola_id=p_school AND b.turma_id=link.peer_turma AND b.versao_id=(v_pending->>link.peer_turma::text)::uuid
         AND b.disciplina_id=a.disciplina_id AND b.professor_id=a.professor_id AND b.sala_id IS NOT DISTINCT FROM a.sala_id
         AND (sb.dia_semana,sb.inicio,sb.fim)=(sa.dia_semana,sa.inicio,sa.fim)))
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 -- A prospective cohort must be checked against itself, not against old
 -- times from another class in the same transaction. All changes roll back
 -- if any canonical publication rejects the proposed result.
 UPDATE public.horario_versoes SET status='arquivada',updated_at=now()
   WHERE escola_id=p_school AND id=ANY(v_official) AND status='publicada';
 WHILE v_pending<>'{}'::jsonb LOOP
   v_progress:=false;
   FOR v_rep IN SELECT key::uuid AS turma_id,value::uuid AS versao_id FROM jsonb_each_text(v_pending) ORDER BY key LOOP
     CONTINUE WHEN EXISTS(SELECT 1 FROM public.quadro_horarios q
       WHERE q.escola_id=p_school AND q.turma_id=v_rep.turma_id AND q.versao_id=v_rep.versao_id
         AND v_pending ? q.aula_conjunta_turma_id::text);
     PERFORM public.publish_horario_versao(p_school,v_rep.turma_id,v_rep.versao_id);
     v_pending:=v_pending-v_rep.turma_id::text;
     v_progress:=true;
   END LOOP;
   IF NOT v_progress THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF p_assignment IS NOT NULL THEN
   SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush IMMEDIATE;
   SET CONSTRAINTS internal.trg_teacher_timetable_sync_flush DEFERRED;
 END IF;
 -- Validate the proposed effective timetable, not a mixture of previous official
 -- UUIDs and newly generated IDs. The existing publication guard still applies.
 IF EXISTS(
 WITH versions AS (
  SELECT DISTINCT ON (hv.turma_id) hv.id,hv.turma_id
  FROM public.horario_versoes hv JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
  JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
  WHERE hv.escola_id=p_school AND hv.status IN ('draft','publicada') AND t.session_id=y.id AND t.status_validacao='ativo'
  ORDER BY hv.turma_id,(hv.status='draft') DESC,hv.created_at DESC,hv.id
 ), lessons AS (
 SELECT q.*,s.dia_semana,s.inicio,s.fim FROM versions effective_version JOIN public.quadro_horarios q ON q.versao_id=effective_version.id AND q.turma_id=effective_version.turma_id
 JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id WHERE q.escola_id=p_school
 )
 SELECT 1 FROM lessons a JOIN lessons b ON b.id<>a.id AND a.dia_semana=b.dia_semana AND a.inicio<b.fim AND b.inicio<a.fim
 WHERE a.turma_id=ANY(v_affected) AND a.slot_id IN
   (SELECT (v_map->>x::text)::uuid FROM unnest(v_changed) x)
 AND (a.turma_id=b.turma_id OR (a.professor_id IS NOT NULL AND a.professor_id=b.professor_id) OR (a.sala_id IS NOT NULL AND a.sala_id=b.sala_id))
 AND NOT coalesce((a.turma_id<>b.turma_id AND (a.aula_conjunta_turma_id=b.turma_id OR b.aula_conjunta_turma_id=a.turma_id)
   AND a.disciplina_id=b.disciplina_id AND a.professor_id IS NOT NULL AND a.professor_id=b.professor_id
   AND a.sala_id IS NOT DISTINCT FROM b.sala_id AND a.inicio=b.inicio AND a.fim=b.fim),false)
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_CONFLICT' USING ERRCODE='23514'; END IF;
 -- Retirement alone changes the duration input even if no replacement was inserted.
 FOR d IN SELECT DISTINCT turno_id FROM public.horario_slots WHERE escola_id=p_school AND id=ANY(v_changed) LOOP
   PERFORM internal.assert_teacher_duration_load(p_school,NULL,d.turno_id);
 END LOOP;
 RETURN jsonb_build_object('items',v_items,'slot_id_map',v_map,'affected_turmas',to_jsonb(v_affected));
END $function$;

CREATE OR REPLACE FUNCTION internal.horario_slot_revision_plan_v1(p_school uuid, p_turno text, p_day integer, p_previous jsonb, p_next jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE plan jsonb; active_count integer;
BEGIN
 IF p_school IS NULL OR p_turno IS NULL OR p_turno NOT IN ('matinal','tarde','noite')
    OR p_day IS NULL OR p_day NOT BETWEEN 1 AND 7
    OR jsonb_typeof(p_previous) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_next) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_previous)>224 OR jsonb_array_length(p_next)>224
 THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;

 -- Previous must contain the entire current day, not just a subset. Compare
 -- typed values (rather than text timestamps or nullable interval flags).
 SELECT count(*) INTO active_count FROM public.horario_slots
 WHERE escola_id=p_school AND turno_id=p_turno AND dia_semana=p_day AND retired_at IS NULL;
 IF active_count<>jsonb_array_length(p_previous)
 OR (SELECT count(DISTINCT id) FROM jsonb_to_recordset(p_previous) p(id uuid))<>active_count
 OR EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_previous) p(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
   LEFT JOIN public.horario_slots s ON s.id=p.id AND s.escola_id=p_school
      AND s.turno_id=p_turno AND s.dia_semana=p_day AND s.retired_at IS NULL
   WHERE s.id IS NULL OR (s.ordem,s.inicio,s.fim,coalesce(s.is_intervalo,false))
        IS DISTINCT FROM (p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false))
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF;

 -- Existing UUID means retain the logical slot; absence means a new slot.
 -- Never accept a client-supplied ID from another day, tenant or revision.
 IF EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_next) n(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
   WHERE n.ordem IS NULL OR n.ordem NOT BETWEEN 1 AND 10000 OR n.inicio IS NULL OR n.fim IS NULL
      OR n.inicio>=n.fim OR (n.id IS NOT NULL AND NOT EXISTS(
       SELECT 1 FROM jsonb_to_recordset(p_previous) p(id uuid) WHERE p.id=n.id))
 ) OR EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_next) n(id uuid) WHERE n.id IS NOT NULL GROUP BY n.id HAVING count(*)>1
 ) OR (SELECT count(DISTINCT ordem) FROM jsonb_to_recordset(p_next) n(ordem integer))<>jsonb_array_length(p_next)
 OR EXISTS (
   SELECT 1 FROM jsonb_to_recordset(p_next) n(ordem integer,inicio time,fim time)
   JOIN jsonb_to_recordset(p_next) m(ordem integer,inicio time,fim time)
     ON n.ordem<m.ordem AND n.fim>m.inicio
 ) THEN RAISE EXCEPTION 'HORARIO_REVISION_INVALID' USING ERRCODE='22023'; END IF;

 WITH previous AS (
   SELECT * FROM jsonb_to_recordset(p_previous) p(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
 ), next AS (
   SELECT * FROM jsonb_to_recordset(p_next) n(id uuid,ordem integer,inicio time,fim time,is_intervalo boolean)
 ), changes AS (
   SELECT p.id AS old_id,coalesce(p.is_intervalo,false) AS old_interval,n.ordem,n.inicio,n.fim,coalesce(n.is_intervalo,false) AS is_intervalo,
   CASE WHEN p.id IS NULL THEN 'insert' WHEN n.id IS NULL THEN 'remove'
     WHEN (p.ordem,p.inicio,p.fim,coalesce(p.is_intervalo,false)) IS DISTINCT FROM
          (n.ordem,n.inicio,n.fim,coalesce(n.is_intervalo,false)) THEN 'replace' ELSE 'keep' END AS action
   FROM previous p FULL JOIN next n ON p.id=n.id
 ), impact AS (
   SELECT c.*,
    (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v
     ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.slot_id=c.old_id AND v.status='draft') AS draft_lessons,
    (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v
     ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.slot_id=c.old_id AND v.status='publicada') AS published_lessons,
    (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v
     ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
     WHERE q.escola_id=p_school AND q.slot_id=c.old_id AND v.status='arquivada') AS archived_lessons,
    (SELECT count(*) FROM public.substituicoes_professores sub WHERE sub.slot_id=c.old_id) AS substitution_refs
   FROM changes c
 )
 SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.ordem NULLS LAST,i.old_id),'[]'::jsonb) INTO plan FROM impact i;
 -- No silent loss of live lessons, and substitution semantics need explicit
 -- reconciliation. Archived references remain valid on the retired old UUID.
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(plan) i(action text,old_interval boolean,is_intervalo boolean,draft_lessons bigint,published_lessons bigint,substitution_refs bigint)
   WHERE (i.action IN ('remove','replace') AND i.substitution_refs>0)
   OR ((i.action='remove' OR (i.action='replace' AND i.is_intervalo AND NOT i.old_interval)) AND i.draft_lessons+i.published_lessons>0))
 THEN RAISE EXCEPTION 'HORARIO_REVISION_REMAP_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN plan;
END $function$;

CREATE OR REPLACE FUNCTION public.class_timetable_proposals(p_escola_id uuid, p_ano_letivo_id uuid, p_turma_id uuid, p_action text, p_request_id uuid DEFAULT NULL::uuid, p_version_id uuid DEFAULT NULL::uuid, p_message text DEFAULT NULL::text, p_decision text DEFAULT NULL::text, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 v_actor uuid:=auth.uid(); v_role text; v_director boolean; v_manager boolean;
 v_version uuid; v_published_at timestamptz; v_proposal public.horario_eventos%ROWTYPE;
 v_decided public.horario_eventos%ROWTYPE; v_items jsonb; v_has_more boolean;
 v_message text:=pg_catalog.regexp_replace(coalesce(p_message,''),'^[[:space:]]+|[[:space:]]+$','','g');
BEGIN
 IF v_actor IS NULL OR NOT public.klasse_auth_session_live()
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('list','submit','decide')
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
 SELECT eu.papel INTO v_role FROM public.escola_users eu
 JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
 WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
 AND eu.papel IN ('professor','admin','admin_escola','admin_financeiro','admin_secretaria','diretor')
 FOR SHARE OF eu,pr;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 v_manager:=v_role IN ('admin','admin_escola','admin_financeiro','admin_secretaria','diretor');
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_ano_letivo_id AND y.escola_id=p_escola_id
 AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_YEAR' USING ERRCODE='23514'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.professores p WHERE p.id=t.diretor_turma_id
 AND p.escola_id=t.escola_id AND p.profile_id=v_actor) AND v_role='professor'
 INTO v_director FROM public.turmas t WHERE t.id=p_turma_id AND t.escola_id=p_escola_id
 AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
 AND t.status_fecho='ABERTO' FOR SHARE OF t;
 IF NOT FOUND OR NOT (v_director OR v_manager)
 OR (p_action='submit' AND NOT v_director) OR (p_action='decide' AND NOT v_manager)
 THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT h.id,h.publicado_em INTO v_version,v_published_at FROM public.horario_versoes h
 WHERE h.escola_id=p_escola_id AND h.turma_id=p_turma_id AND h.status='publicada' FOR SHARE;
 IF p_action='submit' THEN
   IF p_request_id IS NULL OR p_version_id IS NULL OR p_published_at IS NULL OR p_decision IS NOT NULL
     OR pg_catalog.char_length(v_message) NOT BETWEEN 10 AND 1500
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
   -- Retrying an already committed proposal is safe even if publication changed.
   SELECT * INTO v_proposal FROM public.horario_eventos e WHERE e.id=p_request_id;
   IF FOUND THEN
     IF v_proposal.escola_id=p_escola_id AND v_proposal.turma_id=p_turma_id
     AND v_proposal.tipo='DIRECTOR_PROPOSAL' AND v_proposal.created_by=v_actor
     AND v_proposal.payload->>'base_version_id'=p_version_id::text AND (v_proposal.payload->>'base_published_at')::timestamptz=p_published_at
     AND v_proposal.payload->>'message'=v_message
     THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',false); END IF;
     RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   IF v_version IS NULL OR v_version IS DISTINCT FROM p_version_id OR v_published_at IS DISTINCT FROM p_published_at
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'; END IF;
   INSERT INTO public.horario_eventos(id,escola_id,turma_id,versao_id,tipo,payload,created_by)
   VALUES(p_request_id,p_escola_id,p_turma_id,v_version,'DIRECTOR_PROPOSAL',
    pg_catalog.jsonb_build_object('message',v_message,'base_version_id',v_version,'base_published_at',v_published_at),v_actor)
   ON CONFLICT(id) DO NOTHING;
   IF NOT FOUND THEN
    SELECT * INTO v_proposal FROM public.horario_eventos e WHERE e.id=p_request_id;
    IF v_proposal.escola_id=p_escola_id AND v_proposal.turma_id=p_turma_id
    AND v_proposal.tipo='DIRECTOR_PROPOSAL' AND v_proposal.created_by=v_actor
    AND v_proposal.payload->>'base_version_id'=p_version_id::text AND (v_proposal.payload->>'base_published_at')::timestamptz=p_published_at AND v_proposal.payload->>'message'=v_message
    THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',false); END IF;
    RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   RETURN pg_catalog.jsonb_build_object('id',p_request_id,'created',true);
 ELSIF p_action='decide' THEN
   IF p_request_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('accepted','rejected')
    OR pg_catalog.char_length(v_message) NOT BETWEEN 3 AND 1500
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_proposal FROM public.horario_eventos e
   WHERE e.id=p_request_id AND e.escola_id=p_escola_id AND e.turma_id=p_turma_id
    AND e.tipo='DIRECTOR_PROPOSAL' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_NOT_FOUND' USING ERRCODE='P0002'; END IF;
   SELECT * INTO v_decided FROM public.horario_eventos e
   WHERE e.escola_id=p_escola_id AND e.turma_id=p_turma_id AND e.tipo='DIRECTOR_PROPOSAL_DECISION'
    AND e.payload->>'proposal_id'=p_request_id::text;
   IF FOUND THEN
    IF v_decided.payload->>'decision'=p_decision AND v_decided.payload->>'message'=v_message
    THEN RETURN pg_catalog.jsonb_build_object('id',p_request_id,'changed',false); END IF;
    RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001';
   END IF;
   IF p_decision='accepted' AND (v_version IS NULL OR v_proposal.payload->>'base_version_id' IS DISTINCT FROM v_version::text
    OR (v_proposal.payload->>'base_published_at')::timestamptz IS DISTINCT FROM v_published_at)
   THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'; END IF;
   INSERT INTO public.horario_eventos(escola_id,turma_id,versao_id,tipo,payload,created_by)
   VALUES(p_escola_id,p_turma_id,v_proposal.versao_id,'DIRECTOR_PROPOSAL_DECISION',
    pg_catalog.jsonb_build_object('proposal_id',p_request_id,'decision',p_decision,'message',v_message),v_actor);
   RETURN pg_catalog.jsonb_build_object('id',p_request_id,'changed',true);
 END IF;

 IF (p_before IS NULL) IS DISTINCT FROM (p_request_id IS NULL) THEN RAISE EXCEPTION 'TIMETABLE_PROPOSAL_INPUT' USING ERRCODE='22023'; END IF;
 WITH page AS MATERIALIZED (
 SELECT e.id,e.created_at,e.payload,e.created_by FROM public.horario_eventos e
 WHERE e.escola_id=p_escola_id AND e.turma_id=p_turma_id AND e.tipo='DIRECTOR_PROPOSAL'
 AND (p_before IS NULL OR (e.created_at,e.id)<(p_before,p_request_id))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 31
 ), items AS (
 SELECT e.id,e.created_at,e.payload->>'message' AS message,e.payload->>'base_version_id' AS base_version_id,
  coalesce(d.payload->>'decision','pending') AS status,d.payload->>'message' AS response,
  d.created_at AS decided_at,
  (v_version IS NULL OR e.payload->>'base_version_id' IS DISTINCT FROM v_version::text
   OR (e.payload->>'base_published_at')::timestamptz IS DISTINCT FROM v_published_at) AS stale
 FROM (SELECT * FROM page ORDER BY created_at DESC,id DESC LIMIT 30) e
 LEFT JOIN public.horario_eventos d ON d.escola_id=p_escola_id AND d.turma_id=p_turma_id
 AND d.tipo='DIRECTOR_PROPOSAL_DECISION' AND d.payload->>'proposal_id'=e.id::text
 )
 SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) ORDER BY i.created_at DESC,i.id DESC),'[]'::jsonb),
 (SELECT count(*)>30 FROM page) INTO v_items,v_has_more FROM items i;
 RETURN pg_catalog.jsonb_build_object('items',v_items,'has_more',v_has_more,'published_version_id',v_version,
  'published_at',v_published_at,'can_submit',v_director,'can_decide',v_manager);
END $function$;
CREATE TRIGGER trg_horario_active_slot_reference_guard BEFORE INSERT OR UPDATE ON public.quadro_horarios
 FOR EACH ROW EXECUTE FUNCTION internal.horario_active_slot_reference_guard();
CREATE CONSTRAINT TRIGGER trg_teacher_timetable_sync_flush AFTER INSERT ON internal.teacher_timetable_sync_queue
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION internal.flush_teacher_timetable_sync();
-- Seed bypasses the guard the way history was written before it existed:
-- publicada/arquivada rows still referencing retired slots.
ALTER TABLE public.quadro_horarios DISABLE TRIGGER trg_horario_active_slot_reference_guard;
INSERT INTO public.anos_letivos VALUES(public.fixture_id(10),public.fixture_id(1),true,NULL,'2026/2027');
INSERT INTO public.turmas VALUES
 (public.fixture_id(20),public.fixture_id(1),public.fixture_id(10),public.fixture_id(10),'ativo','ABERTO','2026/2027',public.fixture_id(31),public.fixture_id(30)),
 (public.fixture_id(21),public.fixture_id(1),public.fixture_id(10),public.fixture_id(10),'ativo','ABERTO','2026/2027',public.fixture_id(31),public.fixture_id(30)),
 (public.fixture_id(22),public.fixture_id(1),public.fixture_id(10),public.fixture_id(10),'ativo','ABERTO','2026/2027',public.fixture_id(31),public.fixture_id(30));
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,retired_at,predecessor_id) VALUES
 (public.fixture_id(70),public.fixture_id(1),'matinal',1,1,'07:00','07:45',now(),NULL),
 (public.fixture_id(71),public.fixture_id(1),'matinal',1,1,'07:30','08:15',NULL,public.fixture_id(70)),
 (public.fixture_id(72),public.fixture_id(1),'matinal',1,2,'07:45','08:30',now(),NULL),
 (public.fixture_id(73),public.fixture_id(2),'matinal',1,1,'07:00','07:45',NULL,NULL),
 (public.fixture_id(74),public.fixture_id(1),'matinal',2,1,'07:00','07:45',NULL,NULL),
 (public.fixture_id(75),public.fixture_id(1),'matinal',3,1,'07:00','07:45',now(),NULL),
 (public.fixture_id(76),public.fixture_id(1),'matinal',3,1,'07:00','07:45',NULL,public.fixture_id(75));
INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES
 (public.fixture_id(80),public.fixture_id(1),public.fixture_id(20),'publicada'),
 (public.fixture_id(81),public.fixture_id(1),public.fixture_id(20),'arquivada'),
 (public.fixture_id(82),public.fixture_id(1),public.fixture_id(20),'draft'),
 (public.fixture_id(83),public.fixture_id(1),public.fixture_id(21),'publicada'),
 (public.fixture_id(84),public.fixture_id(1),public.fixture_id(22),'publicada');
INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,slot_id,versao_id) VALUES
 (public.fixture_id(1),public.fixture_id(20),public.fixture_id(60),public.fixture_id(90),public.fixture_id(70),public.fixture_id(80)),
 (public.fixture_id(1),public.fixture_id(20),public.fixture_id(61),public.fixture_id(90),public.fixture_id(74),public.fixture_id(80)),
 (public.fixture_id(1),public.fixture_id(20),public.fixture_id(60),public.fixture_id(90),public.fixture_id(70),public.fixture_id(81)),
 (public.fixture_id(1),public.fixture_id(20),public.fixture_id(60),public.fixture_id(90),public.fixture_id(74),public.fixture_id(82)),
 (public.fixture_id(1),public.fixture_id(21),public.fixture_id(60),public.fixture_id(90),public.fixture_id(72),public.fixture_id(83)),
 (public.fixture_id(1),public.fixture_id(22),public.fixture_id(60),public.fixture_id(90),public.fixture_id(75),public.fixture_id(84));
INSERT INTO internal.fixture_owners VALUES
 (public.fixture_id(20),public.fixture_id(60),public.fixture_id(91)),
 (public.fixture_id(21),public.fixture_id(60),public.fixture_id(91)),
 (public.fixture_id(22),public.fixture_id(60),public.fixture_id(91));
ALTER TABLE public.quadro_horarios ENABLE TRIGGER trg_horario_active_slot_reference_guard;
