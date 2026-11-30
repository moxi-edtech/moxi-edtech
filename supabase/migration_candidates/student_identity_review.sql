-- Candidate: install after identity guard and RPC integration, in disposable database first.
BEGIN;
CREATE TABLE internal.student_identity_archive_links (
  escola_id uuid NOT NULL,
  source_id uuid PRIMARY KEY REFERENCES public.alunos(id) ON DELETE RESTRICT,
  canonical_id uuid NOT NULL REFERENCES public.alunos(id) ON DELETE RESTRICT,
  archive_id uuid NOT NULL UNIQUE,
  prior_status text,
  prior_deleted_by uuid,
  prior_reason text,
  archived_at timestamptz NOT NULL,
  CHECK(source_id<>canonical_id)
);
CREATE INDEX idx_identity_archive_school_canonical ON internal.student_identity_archive_links(escola_id,canonical_id);
CREATE TABLE internal.student_identity_archive_events (
  escola_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  archive_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES public.alunos(id) ON DELETE RESTRICT,
  canonical_id uuid NOT NULL REFERENCES public.alunos(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK(action IN ('archive','restore')),
  actor_id uuid,
  actor_kind text NOT NULL DEFAULT 'human' CHECK(actor_kind IN ('human','system')),
  CHECK((actor_kind='human' AND actor_id IS NOT NULL) OR (actor_kind='system' AND actor_id IS NULL AND action='archive')),
  reason text NOT NULL CHECK(length(reason) BETWEEN 10 AND 500),
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  transaction_id bigint NOT NULL DEFAULT txid_current(),
  PRIMARY KEY(escola_id,operation_id)
);
ALTER TABLE internal.student_identity_archive_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.student_identity_archive_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_identity_archive_links,internal.student_identity_archive_events FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.identity_school_authorize(p_escola_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION internal.identity_school_authorize(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION internal.identity_review_authorize(p_escola_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role='super_admin'
  ) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION internal.identity_review_authorize(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Exclude only reviewed aliases, never ordinary archived or ambiguous historical records.
CREATE OR REPLACE FUNCTION internal.student_identity_candidates(p_escola_id uuid,p_nome text,p_birth date,p_bi text,p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT c.id FROM (
    SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id
      AND internal.student_identity_doc(a.bi_numero) IN (internal.student_identity_doc(p_bi),internal.student_identity_doc(p_doc))
    UNION
    SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id
      AND internal.student_identity_doc(a.numero_documento) IN (internal.student_identity_doc(p_bi),internal.student_identity_doc(p_doc))
    UNION
    SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id
      AND internal.student_identity_name(coalesce(a.nome,a.nome_completo))=internal.student_identity_name(p_nome)
      AND a.data_nascimento=p_birth
  ) c
  WHERE NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=p_escola_id AND l.source_id=c.id)
$$;

-- Source/target cannot change while an active alias depends on its identity.
CREATE FUNCTION internal.guard_identity_archive_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM internal.student_identity_fence(OLD.escola_id);
    IF EXISTS(SELECT 1 FROM internal.student_identity_candidates(OLD.escola_id,coalesce(OLD.nome,OLD.nome_completo),OLD.data_nascimento,OLD.bi_numero,OLD.numero_documento) x WHERE x.aluno_id<>OLD.id)
       OR EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=OLD.escola_id AND OLD.id IN (l.source_id,l.canonical_id)) THEN
      RAISE EXCEPTION 'IDENTITY_ARCHIVE_LINK_ACTIVE' USING ERRCODE='P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF (OLD.deleted_at IS NULL)<>(NEW.deleted_at IS NULL) THEN
    PERFORM internal.student_identity_fence(OLD.escola_id);
    IF EXISTS(SELECT 1 FROM internal.student_identity_candidates(OLD.escola_id,coalesce(NEW.nome,NEW.nome_completo),NEW.data_nascimento,NEW.bi_numero,NEW.numero_documento) x WHERE x.aluno_id<>OLD.id)
      AND NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=OLD.escola_id AND l.source_id=OLD.id AND NEW.deleted_at IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_events e WHERE e.escola_id=OLD.escola_id AND e.source_id=OLD.id AND e.action='restore' AND e.transaction_id=txid_current() AND NEW.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
    END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=OLD.escola_id AND l.source_id=OLD.id)
     AND (OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'IDENTITY_ARCHIVE_LINK_ACTIVE' USING ERRCODE='P0001';
  END IF;
  IF EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=OLD.escola_id AND l.canonical_id=OLD.id)
    AND ROW(NEW.escola_id,NEW.nome,NEW.nome_completo,NEW.data_nascimento,NEW.bi_numero,NEW.numero_documento,NEW.deleted_at)
        IS DISTINCT FROM ROW(OLD.escola_id,OLD.nome,OLD.nome_completo,OLD.data_nascimento,OLD.bi_numero,OLD.numero_documento,OLD.deleted_at) THEN
    RAISE EXCEPTION 'IDENTITY_ARCHIVE_LINK_ACTIVE' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_identity_archive_link() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_identity_archive_link_guard BEFORE UPDATE OR DELETE ON public.alunos
FOR EACH ROW EXECUTE FUNCTION internal.guard_identity_archive_link();

-- Read-only dependency inventory, never move or delete academic/financial records.
-- Includes foreign keys and non-FK aluno_id columns in operational schemas.
CREATE FUNCTION internal.student_identity_dependencies(p_id uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE r record; v_found boolean; v_result text[]:=ARRAY[]::text[];
BEGIN
  FOR r IN
    SELECT DISTINCT n.nspname AS sch,c.relname AS tbl,a.attname AS col
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
    WHERE c.relkind IN ('r','p') AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped
      AND n.nspname IN ('public','financeiro','internal')
      AND a.atttypid='uuid'::regtype
      AND (a.attname='aluno_id' OR EXISTS(
        SELECT 1 FROM pg_catalog.pg_constraint k
        WHERE k.conrelid=c.oid AND k.contype='f' AND k.confrelid='public.alunos'::regclass
          AND a.attnum=ANY(k.conkey)
      ))
      AND NOT(n.nspname='internal' AND c.relname IN ('student_identity_archive_links','student_identity_archive_events'))
    ORDER BY 1,2,3
  LOOP
    EXECUTE pg_catalog.format('SELECT EXISTS(SELECT 1 FROM %I.%I WHERE %I=$1)',r.sch,r.tbl,r.col) INTO v_found USING p_id;
    IF v_found THEN v_result:=pg_catalog.array_append(v_result,r.sch||'.'||r.tbl); END IF;
  END LOOP;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_dependencies(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_identity_safe_pair(p_source public.alunos,p_target public.alunos) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT coalesce(
    p_source.id<>p_target.id AND p_source.escola_id=p_target.escola_id
    AND internal.student_identity_name(coalesce(p_source.nome,p_source.nome_completo))=internal.student_identity_name(coalesce(p_target.nome,p_target.nome_completo))
    AND p_source.data_nascimento=p_target.data_nascimento
    -- Source documents must be a subset of target documents, not contradictory.
    AND (internal.student_identity_doc(p_target.bi_numero) IS NOT NULL OR internal.student_identity_doc(p_target.numero_documento) IS NOT NULL)
    AND pg_catalog.array_remove(ARRAY[internal.student_identity_doc(p_source.bi_numero),internal.student_identity_doc(p_source.numero_documento)],NULL)
        <@ pg_catalog.array_remove(ARRAY[internal.student_identity_doc(p_target.bi_numero),internal.student_identity_doc(p_target.numero_documento)],NULL)
    AND p_source.profile_id IS NULL AND p_source.usuario_auth_id IS NULL
    AND NOT coalesce(p_source.acesso_liberado,false),false)
$$;
REVOKE ALL ON FUNCTION internal.student_identity_safe_pair(public.alunos,public.alunos) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_identity_review_list(p_escola_id uuid,p_after_left uuid DEFAULT NULL,p_after_right uuid DEFAULT NULL,p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM internal.identity_review_authorize(p_escola_id);
  IF (p_after_left IS NULL)<>(p_after_right IS NULL) THEN RAISE EXCEPTION 'INVALID_CURSOR' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('left_id',q.left_id,'right_id',q.right_id,'left_nome',q.left_nome,'right_nome',q.right_nome,'left_processo',q.left_processo,'right_processo',q.right_processo) ORDER BY q.left_id,q.right_id),'[]'::jsonb) INTO v_result
  FROM (
    SELECT a.id left_id,b.id right_id,a.nome left_nome,b.nome right_nome,a.numero_processo left_processo,b.numero_processo right_processo
    FROM public.alunos a
    CROSS JOIN LATERAL internal.student_identity_candidates(p_escola_id,coalesce(a.nome,a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento) c
    JOIN public.alunos b ON b.id=c.aluno_id AND b.escola_id=p_escola_id
    WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL AND b.deleted_at IS NULL AND a.id<b.id
      AND (p_after_left IS NULL OR (a.id,b.id)>(p_after_left,p_after_right))
    ORDER BY a.id,b.id LIMIT greatest(1,least(coalesce(p_limit,25),50))
  ) q;
  RETURN v_result;
END $$;

CREATE FUNCTION public.student_identity_review_preview(p_escola_id uuid,p_source_id uuid,p_canonical_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE s public.alunos%ROWTYPE; t public.alunos%ROWTYPE; v_deps text[];
BEGIN
  PERFORM internal.identity_review_authorize(p_escola_id);
  SELECT * INTO s FROM public.alunos WHERE escola_id=p_escola_id AND id=p_source_id AND deleted_at IS NULL;
  SELECT * INTO t FROM public.alunos WHERE escola_id=p_escola_id AND id=p_canonical_id AND deleted_at IS NULL;
  IF s.id IS NULL OR t.id IS NULL OR s.id=t.id THEN RAISE EXCEPTION 'IDENTITY_PAIR_NOT_FOUND' USING ERRCODE='P0001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_escola_id,coalesce(s.nome,s.nome_completo),s.data_nascimento,s.bi_numero,s.numero_documento) c WHERE c.aluno_id=t.id) THEN
    RAISE EXCEPTION 'IDENTITY_PAIR_NOT_FOUND' USING ERRCODE='P0001';
  END IF;
  v_deps:=internal.student_identity_dependencies(s.id);
  RETURN jsonb_build_object('source_id',s.id,'canonical_id',t.id,
    'identity_compatible',internal.student_identity_safe_pair(s,t),
    'dependencies',v_deps,'archive_allowed',internal.student_identity_safe_pair(s,t) AND cardinality(v_deps)=0
      AND NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=p_escola_id AND l.canonical_id=s.id)
      AND NOT EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_escola_id,coalesce(s.nome,s.nome_completo),s.data_nascimento,s.bi_numero,s.numero_documento) c WHERE c.aluno_id NOT IN(s.id,t.id)),
    'source_matriculas',(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.aluno_id=s.id),
    'canonical_matriculas',(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=p_escola_id AND m.aluno_id=t.id),
    'source_notas',(SELECT count(*) FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id WHERE m.escola_id=p_escola_id AND m.aluno_id=s.id),
    'canonical_notas',(SELECT count(*) FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id WHERE m.escola_id=p_escola_id AND m.aluno_id=t.id),
    'source_pagamentos',(SELECT count(*) FROM public.pagamentos p WHERE p.escola_id=p_escola_id AND p.aluno_id=s.id),
    'canonical_pagamentos',(SELECT count(*) FROM public.pagamentos p WHERE p.escola_id=p_escola_id AND p.aluno_id=t.id),
    'source_documentos',(SELECT count(*) FROM public.documentos_emitidos d WHERE d.escola_id=p_escola_id AND d.aluno_id=s.id),
    'canonical_documentos',(SELECT count(*) FROM public.documentos_emitidos d WHERE d.escola_id=p_escola_id AND d.aluno_id=t.id));
END $$;

CREATE FUNCTION public.student_identity_archive_list(p_escola_id uuid,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM internal.identity_review_authorize(p_escola_id);
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.archive_id),'[]'::jsonb) INTO v_result FROM (
    SELECT l.archive_id,l.source_id,l.canonical_id,s.nome AS source_nome,s.numero_processo AS source_processo,t.nome AS canonical_nome,t.numero_processo AS canonical_processo,l.archived_at
    FROM internal.student_identity_archive_links l
    JOIN public.alunos s ON s.id=l.source_id AND s.escola_id=p_escola_id
    JOIN public.alunos t ON t.id=l.canonical_id AND t.escola_id=p_escola_id
    WHERE l.escola_id=p_escola_id AND (p_after IS NULL OR l.archive_id>p_after)
    ORDER BY l.archive_id LIMIT greatest(1,least(coalesce(p_limit,25),50))
  ) q;
  RETURN v_result;
END $$;

CREATE FUNCTION internal.student_identity_archive(p_escola_id uuid,p_source_id uuid,p_canonical_id uuid,p_operation_id uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE s public.alunos%ROWTYPE; t public.alunos%ROWTYPE; e internal.student_identity_archive_events%ROWTYPE; v_at timestamptz:=clock_timestamp();
BEGIN
  -- Internal only. Caller is the trusted reconciliation engine.
  IF p_operation_id IS NULL OR p_source_id IS NULL OR p_canonical_id IS NULL OR p_source_id=p_canonical_id OR length(coalesce(btrim(p_reason),'')) NOT BETWEEN 10 AND 500 THEN RAISE EXCEPTION 'INVALID_ARCHIVE_REQUEST' USING ERRCODE='22023'; END IF;
  PERFORM internal.student_identity_fence(p_escola_id);
  SELECT * INTO e FROM internal.student_identity_archive_events WHERE escola_id=p_escola_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF e.action<>'archive' OR e.source_id<>p_source_id OR e.canonical_id<>p_canonical_id OR e.reason<>btrim(p_reason) THEN RAISE EXCEPTION 'IDENTITY_OPERATION_CONFLICT' USING ERRCODE='P0001'; END IF;
    RETURN jsonb_build_object('ok',true,'archive_id',e.archive_id,'idempotent',true);
  END IF;
  PERFORM 1 FROM public.alunos WHERE escola_id=p_escola_id AND id IN (p_source_id,p_canonical_id) ORDER BY id FOR UPDATE;
  SELECT * INTO s FROM public.alunos WHERE escola_id=p_escola_id AND id=p_source_id AND deleted_at IS NULL;
  SELECT * INTO t FROM public.alunos WHERE escola_id=p_escola_id AND id=p_canonical_id AND deleted_at IS NULL;
  IF s.id IS NULL OR t.id IS NULL OR NOT internal.student_identity_safe_pair(s,t)
    OR EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=p_escola_id AND l.canonical_id=s.id)
    OR cardinality(internal.student_identity_dependencies(s.id))<>0
    OR EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_escola_id,coalesce(s.nome,s.nome_completo),s.data_nascimento,s.bi_numero,s.numero_documento) c WHERE c.aluno_id NOT IN (s.id,t.id)) THEN
    RAISE EXCEPTION 'IDENTITY_MANUAL_RECONCILIATION_REQUIRED' USING ERRCODE='P0001';
  END IF;
  INSERT INTO internal.student_identity_archive_links(escola_id,source_id,canonical_id,archive_id,prior_status,prior_deleted_by,prior_reason,archived_at)
  VALUES(p_escola_id,s.id,t.id,p_operation_id,s.status,s.deleted_by,s.deletion_reason,v_at);
  UPDATE public.alunos SET deleted_at=v_at,deleted_by=NULL,deletion_reason=btrim(p_reason),status='inativo'
    WHERE id=s.id AND escola_id=p_escola_id AND deleted_at IS NULL;
  INSERT INTO internal.student_identity_archive_events(escola_id,operation_id,archive_id,source_id,canonical_id,action,actor_id,actor_kind,reason)
    VALUES(p_escola_id,p_operation_id,p_operation_id,s.id,t.id,'archive',NULL,'system',btrim(p_reason));
  RETURN jsonb_build_object('ok',true,'archive_id',p_operation_id);
END $$;

CREATE FUNCTION public.student_identity_restore(p_escola_id uuid,p_archive_id uuid,p_operation_id uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE l internal.student_identity_archive_links%ROWTYPE; e internal.student_identity_archive_events%ROWTYPE; s public.alunos%ROWTYPE; t public.alunos%ROWTYPE;
BEGIN
  PERFORM internal.identity_review_authorize(p_escola_id);
  IF p_archive_id IS NULL OR p_operation_id IS NULL OR length(coalesce(btrim(p_reason),'')) NOT BETWEEN 10 AND 500 THEN RAISE EXCEPTION 'INVALID_RESTORE_REQUEST' USING ERRCODE='22023'; END IF;
  PERFORM internal.student_identity_fence(p_escola_id);
  SELECT * INTO e FROM internal.student_identity_archive_events WHERE escola_id=p_escola_id AND operation_id=p_operation_id;
  IF FOUND THEN
    IF e.action<>'restore' OR e.archive_id<>p_archive_id OR e.reason<>btrim(p_reason) THEN RAISE EXCEPTION 'IDENTITY_OPERATION_CONFLICT' USING ERRCODE='P0001'; END IF;
    RETURN jsonb_build_object('ok',true,'archive_id',e.archive_id,'idempotent',true);
  END IF;
  SELECT * INTO l FROM internal.student_identity_archive_links WHERE escola_id=p_escola_id AND archive_id=p_archive_id FOR UPDATE;
  IF l.source_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_ARCHIVE_NOT_FOUND' USING ERRCODE='P0001'; END IF;
  PERFORM 1 FROM public.alunos WHERE escola_id=p_escola_id AND id IN(l.source_id,l.canonical_id) ORDER BY id FOR UPDATE;
  SELECT * INTO s FROM public.alunos WHERE escola_id=p_escola_id AND id=l.source_id AND deleted_at=l.archived_at;
  SELECT * INTO t FROM public.alunos WHERE escola_id=p_escola_id AND id=l.canonical_id AND deleted_at IS NULL;
  IF s.id IS NULL OR t.id IS NULL OR NOT internal.student_identity_safe_pair(s,t)
    OR cardinality(internal.student_identity_dependencies(s.id))<>0
    OR EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_escola_id,coalesce(s.nome,s.nome_completo),s.data_nascimento,s.bi_numero,s.numero_documento) c WHERE c.aluno_id NOT IN(s.id,t.id)) THEN
    RAISE EXCEPTION 'IDENTITY_MANUAL_RECONCILIATION_REQUIRED' USING ERRCODE='P0001';
  END IF;
  -- The archived row stays intact. Reversal intentionally restores the reviewed original pair only.
  INSERT INTO internal.student_identity_archive_events(escola_id,operation_id,archive_id,source_id,canonical_id,action,actor_id,reason)
    VALUES(p_escola_id,p_operation_id,p_archive_id,s.id,t.id,'restore',auth.uid(),btrim(p_reason));
  DELETE FROM internal.student_identity_archive_links WHERE escola_id=p_escola_id AND archive_id=p_archive_id;
  UPDATE public.alunos SET deleted_at=NULL,deleted_by=l.prior_deleted_by,deletion_reason=l.prior_reason,status=l.prior_status
    WHERE escola_id=p_escola_id AND id=s.id AND deleted_at=l.archived_at;
  RETURN jsonb_build_object('ok',true,'archive_id',p_archive_id);
END $$;
-- Serialize references with archive/restore row locks. This also covers legacy
-- operational tables which have aluno_id but no foreign key.
CREATE FUNCTION internal.guard_archived_student_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_id uuid; v_school uuid; v_row jsonb:=to_jsonb(NEW);
BEGIN
  v_id:=nullif(v_row->>TG_ARGV[0],'')::uuid;
  IF v_id IS NULL OR (TG_OP='UPDATE' AND (to_jsonb(OLD)->>TG_ARGV[0]) IS NOT DISTINCT FROM (v_row->>TG_ARGV[0])) THEN RETURN NEW; END IF;
  v_school:=nullif(v_row->>'escola_id','')::uuid;
  PERFORM 1 FROM public.alunos a WHERE a.id=v_id AND (v_school IS NULL OR a.escola_id=v_school) FOR KEY SHARE;
  IF FOUND AND EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.source_id=v_id AND (v_school IS NULL OR l.escola_id=v_school)) THEN
    RAISE EXCEPTION 'IDENTITY_ARCHIVE_LINK_ACTIVE' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_student_reference() FROM PUBLIC,anon,authenticated,service_role;
-- Scope to real base relations, not views/backup/audit snapshots or the archive's own tables.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT n.nspname sch,c.relname tbl,a.attname col,a.attnum
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
    WHERE c.relkind IN ('r','p') AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped
      AND n.nspname IN ('public','financeiro','internal') AND a.atttypid='uuid'::regtype
      AND (a.attname='aluno_id' OR EXISTS(
        SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f'
          AND k.confrelid='public.alunos'::regclass AND a.attnum=ANY(k.conkey)))
      AND NOT(n.nspname='internal' AND c.relname IN ('student_identity_archive_links','student_identity_archive_events'))
      AND c.relname NOT IN ('alunos_excluidos','alunos') AND left(c.relname,4)<>'_bk_'
    ORDER BY 1,2,3
  LOOP
    EXECUTE pg_catalog.format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %I ON %I.%I FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_student_reference(%L)',
      'trg_identity_ref_'||r.attnum,r.col,r.sch,r.tbl,r.col);
  END LOOP;
END $$;

-- Preflight for legacy registration, before external Auth side effects.
CREATE FUNCTION public.student_identity_check_new(p_escola_id uuid,p_nome text,p_birth date,p_bi text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_existing uuid;
BEGIN
  PERFORM internal.identity_school_authorize(p_escola_id);
  v_existing:=internal.student_identity_resolve(p_escola_id,p_nome,p_birth,p_bi,NULL,NULL);
  IF v_existing IS NOT NULL THEN
    -- An existing identity is reused; never link an Auth account or change profile data here.
    -- Require full documentary identity for the HTTP registration reuse path.
    IF p_birth IS NULL OR NOT EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_escola_id AND a.id=v_existing AND a.data_nascimento=p_birth) THEN
      RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
    END IF;
    RETURN jsonb_build_object('ok',true,'aluno_id',v_existing,'reused',true);
  END IF;
  RETURN jsonb_build_object('ok',true,'reused',false);
END $$;
REVOKE ALL ON FUNCTION public.student_identity_check_new(uuid,text,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_identity_check_new(uuid,text,date,text) TO authenticated;
REVOKE ALL ON FUNCTION public.student_identity_review_list(uuid,uuid,uuid,integer),public.student_identity_review_preview(uuid,uuid,uuid),public.student_identity_archive_list(uuid,uuid,integer),public.student_identity_restore(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_identity_review_list(uuid,uuid,uuid,integer),public.student_identity_review_preview(uuid,uuid,uuid),public.student_identity_archive_list(uuid,uuid,integer),public.student_identity_restore(uuid,uuid,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION internal.student_identity_archive(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
