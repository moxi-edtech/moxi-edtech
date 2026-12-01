-- Incremental release: #518 on top of #525; generated, do not hand-edit.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Source: student_identity_rpc_integration.sql
-- Candidate preflight: #525 already owns admission and import. Do not recreate either RPC
-- from the older #518 snapshots. Verified against production catalog on 2026-12-01.
DO $check$
DECLARE r record; v_body text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.admissao_convert_to_matricula(uuid,uuid,jsonb)', '1d5f64f0110257f9128af057cabbbaf2'),
    ('public.importar_alunos_v4(uuid,uuid,text,date)', 'b0bfad84183a4e15e74c6a4cf0b64848')
  ) AS expected(signature,fingerprint)
  LOOP
    SELECT p.prosrc INTO v_body FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(r.signature);
    IF md5(v_body) IS DISTINCT FROM r.fingerprint
       OR position('internal.resolve_student_identity' IN v_body)=0 THEN
      RAISE EXCEPTION 'IDENTITY_RPC_BASE_DRIFT: %', r.signature;
    END IF;
  END LOOP;
END $check$;

-- Source: student_identity_guard.sql
-- CANDIDATE ONLY: generate ordered migration with Supabase CLI and validate on disposable DB.
-- No production changes. All checks operate within a school.
CREATE SCHEMA IF NOT EXISTS internal;
-- #525 owns the per-school transactional fence. Never create a second lock domain.
DO $$ BEGIN
  IF to_regprocedure('internal.archived_identity_fence(uuid)') IS NULL
    OR to_regclass('internal.archived_student_identity_fence') IS NULL THEN
    RAISE EXCEPTION 'IDENTITY_CANONICAL_FENCE_REQUIRED';
  END IF;
END $$;

-- Compatibility names only: normalization and expression indexes are owned by #525.
CREATE FUNCTION internal.student_identity_doc(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT internal.archived_student_doc(p)
$$;
CREATE FUNCTION internal.student_identity_name(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT internal.archived_student_name(p)
$$;
REVOKE ALL ON FUNCTION internal.student_identity_doc(text),internal.student_identity_name(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_identity_fence(p_escola_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_SCHOOL_REQUIRED' USING ERRCODE='22023'; END IF;
  -- Serialize with the deployed #525 writers, including archived finance guards.
  PERFORM internal.archived_identity_fence(p_escola_id);
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_fence(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.student_identity_candidates(p_escola_id uuid,p_nome text,p_birth date,p_bi text,p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.aluno_id FROM internal.archived_identity_matches(p_escola_id,'00000000-0000-0000-0000-000000000000'::uuid,p_nome,p_birth,p_bi,p_doc) m
$$;
REVOKE ALL ON FUNCTION internal.student_identity_candidates(uuid,text,date,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Adapter preserves the #518 error contract; #525 owns all identity decisions.
CREATE FUNCTION internal.student_identity_resolve(p_escola_id uuid,p_nome text,p_birth date,p_bi text,p_doc text,p_explicit_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
 IF p_escola_id IS NULL OR internal.student_identity_name(p_nome) IS NULL OR (p_birth IS NULL AND internal.student_identity_doc(p_bi) IS NULL AND internal.student_identity_doc(p_doc) IS NULL) THEN
  RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
 END IF;
 RETURN internal.resolve_student_identity(p_escola_id,p_nome,p_birth,p_bi,p_doc,p_explicit_id);
EXCEPTION WHEN SQLSTATE 'P0001' THEN
 IF SQLERRM='STUDENT_IDENTITY_CONFLICT' THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 RAISE;
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_resolve(uuid,text,date,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Existing zz_guard_new_student_identity and zz_archived_identity_fence remain in force.

-- Source: student_identity_review.sql
-- Candidate: install after identity guard and RPC integration, in disposable database first.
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

-- Exclude only reviewed, still-valid aliases from resolution. Raw matches remain
-- unchanged for #525 financial/academic guards and duplicate-key prevention.
CREATE FUNCTION internal.student_identity_resolver_matches(p_school uuid,p_student uuid,p_name text,p_birth date,p_bi text,p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.aluno_id
 FROM internal.archived_identity_matches(p_school,p_student,p_name,p_birth,p_bi,p_doc) m
 WHERE NOT EXISTS (
   SELECT 1 FROM internal.student_identity_archive_links l
   JOIN public.alunos s ON s.id=l.source_id AND s.escola_id=l.escola_id AND s.deleted_at=l.archived_at
   JOIN public.alunos t ON t.id=l.canonical_id AND t.escola_id=l.escola_id AND t.deleted_at IS NULL
   WHERE l.escola_id=p_school AND l.source_id=m.aluno_id
     AND s.data_nascimento IS NOT NULL AND s.data_nascimento=t.data_nascimento
     AND internal.archived_student_name(coalesce(nullif(btrim(s.nome),''),s.nome_completo))=internal.archived_student_name(coalesce(nullif(btrim(t.nome),''),t.nome_completo))
     AND cardinality(array_remove(ARRAY[internal.archived_student_doc(s.bi_numero),internal.archived_student_doc(s.numero_documento)],NULL))>0
     AND array_remove(ARRAY[internal.archived_student_doc(s.bi_numero),internal.archived_student_doc(s.numero_documento)],NULL)
         <@ array_remove(ARRAY[internal.archived_student_doc(t.bi_numero),internal.archived_student_doc(t.numero_documento)],NULL)
 )
$$;
REVOKE ALL ON FUNCTION internal.student_identity_resolver_matches(uuid,uuid,text,date,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Fail closed if the deployed resolver changed since review.
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='internal.resolve_student_identity(uuid,text,date,text,text,uuid)'::regprocedure)
   IS DISTINCT FROM '2bc5e75e6cd69488fdf6fc359c8b944e' THEN
   RAISE EXCEPTION 'IDENTITY_CANONICAL_RESOLVER_DRIFT';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION internal.resolve_student_identity(p_school uuid,p_name text,p_birth date,p_bi text,p_doc text,p_explicit uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE a public.alunos%ROWTYPE; v_ids uuid[]; v_name text:=internal.archived_student_name(p_name);
 v_bi text:=internal.archived_student_doc(p_bi); v_doc text:=internal.archived_student_doc(p_doc); v_known text[];
BEGIN
 IF p_school IS NULL OR v_name IS NULL THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 PERFORM internal.archived_identity_fence(p_school);
 SELECT array_agg(c.aluno_id ORDER BY c.aluno_id) INTO v_ids
 FROM internal.student_identity_resolver_matches(p_school,'00000000-0000-0000-0000-000000000000'::uuid,p_name,p_birth,p_bi,p_doc) c;
 IF p_explicit IS NOT NULL THEN
   SELECT * INTO a FROM public.alunos WHERE id=p_explicit AND escola_id=p_school AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 ELSIF coalesce(cardinality(v_ids),0)=0 THEN
   RETURN NULL;
 ELSIF cardinality(v_ids)=1 THEN
   SELECT * INTO a FROM public.alunos WHERE id=v_ids[1] AND escola_id=p_school AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 ELSE
   -- A verified document can distinguish an active pupil from archived
   -- name/birth candidates, but only if no other record claims that document.
   IF v_bi IS NULL AND v_doc IS NULL THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
   SELECT array_agg(c.aluno_id ORDER BY c.aluno_id) INTO v_ids
   FROM internal.student_identity_resolver_matches(p_school,'00000000-0000-0000-0000-000000000000'::uuid,NULL,NULL,p_bi,p_doc) c;
   IF coalesce(cardinality(v_ids),0)<>1 THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
   SELECT * INTO a FROM public.alunos WHERE id=v_ids[1] AND escola_id=p_school AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 END IF;
 v_known:=array_remove(ARRAY[internal.archived_student_doc(a.bi_numero),internal.archived_student_doc(a.numero_documento)],NULL);
 IF v_name IS DISTINCT FROM internal.archived_student_name(coalesce(nullif(btrim(a.nome),''),a.nome_completo))
   OR (p_birth IS NOT NULL AND a.data_nascimento IS NOT NULL AND p_birth<>a.data_nascimento)
   OR (p_explicit IS NULL AND (p_birth IS NULL OR a.data_nascimento IS DISTINCT FROM p_birth OR (v_bi IS NULL AND v_doc IS NULL)))
   OR (v_bi IS NOT NULL AND NOT(v_bi=ANY(v_known)))
   OR (v_doc IS NOT NULL AND NOT(v_doc=ANY(v_known)))
   OR EXISTS(SELECT 1 FROM internal.student_identity_resolver_matches(p_school,a.id,NULL,NULL,p_bi,p_doc))
 THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 RETURN a.id;
END $$;
REVOKE ALL ON FUNCTION internal.resolve_student_identity(uuid,text,date,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.student_identity_candidates(p_escola_id uuid,p_nome text,p_birth date,p_bi text,p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT m.aluno_id FROM internal.student_identity_resolver_matches(p_escola_id,'00000000-0000-0000-0000-000000000000'::uuid,p_nome,p_birth,p_bi,p_doc) m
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
  -- Preserve #525's legitimate archival path for unlinked students.
  -- Restoration of a conflicting identity remains prohibited by #525.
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
    AND internal.student_identity_name(coalesce(nullif(btrim(p_source.nome),''),p_source.nome_completo))=internal.student_identity_name(coalesce(nullif(btrim(p_target.nome),''),p_target.nome_completo))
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
  -- #525 does not permit a duplicate to be reactivated, even by Super Admin.
  -- Keep the alias and audit intact. A future corrected-identity workflow must
  -- supply independently verified replacement keys in the same transaction.
  IF EXISTS(SELECT 1 FROM internal.archived_identity_matches(p_escola_id,s.id,coalesce(nullif(btrim(s.nome),''),s.nome_completo),s.data_nascimento,s.bi_numero,s.numero_documento)) THEN
    RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001';
  END IF;
  -- The archived row stays intact. Reversal is permitted only without a raw identity conflict.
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

-- Source: student_integrity_engine.sql
-- Candidate only; install after student_identity_review.sql.
CREATE TABLE internal.student_integrity_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL,
 left_id uuid NOT NULL,
 right_id uuid NOT NULL,
 reason text NOT NULL CHECK(reason IN ('identity_evidence','academic_evidence','identity_and_academic_evidence','technical_dependencies','multiple_candidates','restored_by_admin','technical_failure')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
 detected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,left_id,right_id), CHECK(left_id<right_id)
);
CREATE INDEX idx_student_integrity_open ON internal.student_integrity_cases(detected_at,id) WHERE status='open';
CREATE TABLE internal.student_integrity_cursor (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 escola_id uuid, aluno_id uuid, checked_at timestamptz
);
INSERT INTO internal.student_integrity_cursor(singleton) VALUES(true);
ALTER TABLE internal.student_integrity_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal.student_integrity_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_cases,internal.student_integrity_cursor FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX idx_student_integrity_scan ON public.alunos(escola_id,id) WHERE deleted_at IS NULL;

-- Automatic reconciliation deliberately requires a matching document on BOTH records,
-- complete name/DOB agreement, and no non-empty source data absent from the destination.
-- No fuzzy matching, no preference for highest grade or newest payment.
CREATE FUNCTION internal.student_integrity_can_archive(s public.alunos,t public.alunos)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT internal.student_identity_safe_pair(s,t)
   AND cardinality(array_remove(ARRAY[internal.student_identity_doc(s.bi_numero),internal.student_identity_doc(s.numero_documento)],NULL))>0
   AND NOT EXISTS (
     SELECT 1 FROM jsonb_each(to_jsonb(s)-ARRAY['id','escola_id','created_at','updated_at','updated_by','numero_processo','status','deleted_at','deleted_by','deletion_reason','bi_numero','numero_documento','nome','nome_completo','tsv','nome_busca','search_text','secretaria_search_tsv']::text[]) kv
     WHERE kv.value NOT IN ('null'::jsonb,'""'::jsonb,'{}'::jsonb,'[]'::jsonb)
       AND kv.value IS DISTINCT FROM to_jsonb(t)->kv.key
   )
   AND (s.status IS NOT DISTINCT FROM t.status OR t.status='ativo')
   AND cardinality(internal.student_identity_dependencies(s.id))=0
   AND NOT EXISTS(SELECT 1 FROM internal.student_identity_archive_links l WHERE l.escola_id=s.escola_id AND l.canonical_id=s.id)
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_can_archive(public.alunos,public.alunos) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_integrity_case(p_school uuid,p_left uuid,p_right uuid,p_reason text)
RETURNS void LANGUAGE sql VOLATILE SET search_path='' AS $$
 INSERT INTO internal.student_integrity_cases(escola_id,left_id,right_id,reason)
 VALUES(p_school,least(p_left,p_right),greatest(p_left,p_right),p_reason)
 ON CONFLICT(escola_id,left_id,right_id) DO UPDATE SET reason=excluded.reason,status='open',checked_at=clock_timestamp()
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_case(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.student_integrity_process_pair(p_school uuid,p_left uuid,p_right uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE a public.alunos%ROWTYPE; b public.alunos%ROWTYPE; v_source uuid; v_target uuid;
  v_ids uuid[]; v_other uuid[]; v_identity boolean; v_academic boolean;
  v_reason text; v_a boolean; v_b boolean; v_result jsonb;
BEGIN
 PERFORM internal.student_identity_fence(p_school);
 PERFORM 1 FROM public.alunos WHERE escola_id=p_school AND id IN(p_left,p_right) ORDER BY id FOR UPDATE;
 SELECT * INTO a FROM public.alunos WHERE escola_id=p_school AND id=p_left AND deleted_at IS NULL;
 SELECT * INTO b FROM public.alunos WHERE escola_id=p_school AND id=p_right AND deleted_at IS NULL;
 IF a.id IS NULL OR b.id IS NULL THEN
   UPDATE internal.student_integrity_cases SET status='resolved',checked_at=clock_timestamp() WHERE escola_id=p_school AND left_id=least(p_left,p_right) AND right_id=greatest(p_left,p_right);
   RETURN 'resolved';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM internal.student_identity_candidates(p_school,coalesce(a.nome,a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento) x WHERE x.aluno_id=b.id) THEN
   UPDATE internal.student_integrity_cases SET status='resolved',checked_at=clock_timestamp() WHERE escola_id=p_school AND left_id=least(p_left,p_right) AND right_id=greatest(p_left,p_right);
   RETURN 'resolved';
 END IF;
 SELECT array_agg(x.aluno_id) INTO v_ids FROM (SELECT aluno_id FROM internal.student_identity_candidates(p_school,coalesce(a.nome,a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento) LIMIT 3) x;
 SELECT array_agg(x.aluno_id) INTO v_other FROM (SELECT aluno_id FROM internal.student_identity_candidates(p_school,coalesce(b.nome,b.nome_completo),b.data_nascimento,b.bi_numero,b.numero_documento) LIMIT 3) x;
 IF EXISTS(SELECT 1 FROM internal.student_identity_archive_events e WHERE e.escola_id=p_school AND e.action='restore' AND least(e.source_id,e.canonical_id)=least(a.id,b.id) AND greatest(e.source_id,e.canonical_id)=greatest(a.id,b.id)) THEN
   PERFORM internal.student_integrity_case(p_school,a.id,b.id,'restored_by_admin'); RETURN 'exception';
 END IF;
 IF cardinality(v_ids)>2 OR cardinality(v_other)>2 THEN
   PERFORM internal.student_integrity_case(p_school,a.id,b.id,'multiple_candidates'); RETURN 'exception';
 END IF;
 v_a:=internal.student_integrity_can_archive(a,b);
 v_b:=internal.student_integrity_can_archive(b,a);
 IF v_a OR v_b THEN
   -- If both are demonstrably interchangeable, keep the stable lowest UUID.
   -- If only one is empty/compatible, keep the one with richer data/dependencies.
   IF v_a AND (NOT v_b OR a.id>b.id) THEN v_source:=a.id;v_target:=b.id;
   ELSE v_source:=b.id;v_target:=a.id; END IF;
   v_result:=internal.student_identity_archive(p_school,v_source,v_target,gen_random_uuid(),'Reconciliação automática: identidade documental equivalente e origem sem dependências');
   IF NOT coalesce((v_result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'IDENTITY_ARCHIVE_FAILED'; END IF;
   UPDATE internal.student_integrity_cases SET status='resolved',checked_at=clock_timestamp() WHERE escola_id=p_school AND left_id=least(a.id,b.id) AND right_id=greatest(a.id,b.id);
   RETURN 'archived';
 END IF;
 v_identity:=NOT (coalesce(a.data_nascimento=b.data_nascimento,false)
   AND coalesce(internal.student_identity_name(coalesce(a.nome,a.nome_completo))=internal.student_identity_name(coalesce(b.nome,b.nome_completo)),false)
   AND array_remove(ARRAY[internal.student_identity_doc(a.bi_numero),internal.student_identity_doc(a.numero_documento)],NULL)
       && array_remove(ARRAY[internal.student_identity_doc(b.bi_numero),internal.student_identity_doc(b.numero_documento)],NULL)
   AND array_remove(ARRAY[internal.student_identity_doc(a.bi_numero),internal.student_identity_doc(a.numero_documento)],NULL)
       <@ array_remove(ARRAY[internal.student_identity_doc(b.bi_numero),internal.student_identity_doc(b.numero_documento)],NULL)
   AND array_remove(ARRAY[internal.student_identity_doc(b.bi_numero),internal.student_identity_doc(b.numero_documento)],NULL)
       <@ array_remove(ARRAY[internal.student_identity_doc(a.bi_numero),internal.student_identity_doc(a.numero_documento)],NULL));
 SELECT EXISTS(
   SELECT 1 FROM public.matriculas ma JOIN public.matriculas mb ON mb.escola_id=ma.escola_id
   JOIN public.notas na ON na.matricula_id=ma.id AND na.escola_id=ma.escola_id
   JOIN public.notas nb ON nb.matricula_id=mb.id AND nb.escola_id=mb.escola_id AND nb.avaliacao_id=na.avaliacao_id
   WHERE ma.escola_id=p_school AND ma.aluno_id=a.id AND mb.aluno_id=b.id
   AND (na.valor,na.is_isento) IS DISTINCT FROM (nb.valor,nb.is_isento)
 ) INTO v_academic;
 v_reason:=CASE WHEN v_identity AND v_academic THEN 'identity_and_academic_evidence' WHEN v_identity THEN 'identity_evidence' WHEN v_academic THEN 'academic_evidence' ELSE 'technical_dependencies' END;
 PERFORM internal.student_integrity_case(p_school,a.id,b.id,v_reason);
 RETURN 'exception';
END $$;
REVOKE ALL ON FUNCTION internal.student_integrity_process_pair(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- One bounded page per invocation; global cursor is durable and prevents starvation
-- across schools. A second runner skips the locked cursor.
CREATE FUNCTION internal.process_student_integrity(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE v_cursor internal.student_integrity_cursor%ROWTYPE; v_school uuid; v_after uuid; r record; p record;
 v_outcome text; v_checked integer:=0; v_archived integer:=0; v_exceptions integer:=0; v_failures integer:=0; v_last uuid;
BEGIN
 SELECT * INTO v_cursor FROM internal.student_integrity_cursor WHERE singleton FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('busy',true); END IF;
 v_school:=v_cursor.escola_id; v_after:=v_cursor.aluno_id;
 IF v_school IS NULL THEN SELECT escola_id INTO v_school FROM public.alunos WHERE deleted_at IS NULL AND escola_id IS NOT NULL ORDER BY escola_id LIMIT 1; END IF;
 IF v_school IS NULL THEN RETURN jsonb_build_object('checked',0,'archived',0,'exceptions',0,'failures',0); END IF;
 FOR r IN SELECT id,nome,nome_completo,data_nascimento,bi_numero,numero_documento FROM public.alunos
   WHERE escola_id=v_school AND (deleted_at IS NULL OR EXISTS(SELECT 1 FROM internal.student_integrity_cases c WHERE c.escola_id=v_school AND c.left_id=public.alunos.id AND c.status='open')) AND (v_after IS NULL OR id>v_after)
   ORDER BY id LIMIT greatest(1,least(coalesce(p_limit,50),100))
 LOOP
   v_last:=r.id; v_checked:=v_checked+1;
   -- Recheck existing open cases, even when a pair no longer shares a key.
   FOR p IN SELECT right_id AS id FROM internal.student_integrity_cases WHERE escola_id=v_school AND left_id=r.id AND status='open'
     UNION SELECT c.aluno_id FROM internal.student_identity_candidates(v_school,coalesce(r.nome,r.nome_completo),r.data_nascimento,r.bi_numero,r.numero_documento) c
       JOIN public.alunos b ON b.id=c.aluno_id AND b.escola_id=v_school AND b.deleted_at IS NULL WHERE c.aluno_id>r.id
     ORDER BY 1 LIMIT 10
   LOOP
     BEGIN
       v_outcome:=internal.student_integrity_process_pair(v_school,r.id,p.id);
       IF v_outcome='archived' THEN v_archived:=v_archived+1; ELSIF v_outcome='exception' THEN v_exceptions:=v_exceptions+1; END IF;
     EXCEPTION WHEN OTHERS THEN
       -- Do not record personal data or arbitrary SQL error messages.
       PERFORM internal.student_integrity_case(v_school,r.id,p.id,'technical_failure');
       v_failures:=v_failures+1;
     END;
   END LOOP;
 END LOOP;
 IF v_checked=0 THEN
   SELECT escola_id INTO v_school FROM public.alunos WHERE deleted_at IS NULL AND escola_id>v_school ORDER BY escola_id LIMIT 1;
   v_last:=NULL;
 END IF;
 UPDATE internal.student_integrity_cursor SET escola_id=v_school,aluno_id=v_last,checked_at=clock_timestamp() WHERE singleton;
 RETURN jsonb_build_object('checked',v_checked,'archived',v_archived,'exceptions',v_exceptions,'failures',v_failures);
END $$;
REVOKE ALL ON FUNCTION internal.process_student_integrity(integer) FROM PUBLIC,anon,authenticated,service_role;

-- Operation reports are unverified symptoms, never authority to archive or merge.
-- They persist in a separate transaction after a rejected operation rolls back.
CREATE TABLE internal.student_integrity_operation_reports(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), escola_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('registration','admission','import','restore','edit','archive')),
 context_id uuid NOT NULL, actor_id uuid NOT NULL, occurrences bigint NOT NULL DEFAULT 1,
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,source,context_id,actor_id)
);
ALTER TABLE internal.student_integrity_operation_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_operation_reports FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.student_integrity_report_block(p_escola_id uuid,p_source text,p_context_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_id uuid; v_context uuid:=coalesce(p_context_id,'00000000-0000-0000-0000-000000000000'::uuid);
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro','admin_secretaria','admin_secretario','diretor']::text[]),false) THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 IF p_source NOT IN ('registration','admission','import','restore','edit','archive') OR p_source IS NULL THEN RAISE EXCEPTION 'INVALID_SOURCE' USING ERRCODE='22023'; END IF;
 -- Bound untrusted context identifiers to real tenant resources.
 IF p_source='registration' THEN v_context:='00000000-0000-0000-0000-000000000000'::uuid;
 ELSIF p_source='admission' AND NOT EXISTS(SELECT 1 FROM public.candidaturas WHERE id=p_context_id AND escola_id=p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 ELSIF p_source='import' AND NOT EXISTS(SELECT 1 FROM public.import_migrations WHERE id=p_context_id AND escola_id=p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 ELSIF p_source IN ('restore','edit','archive') AND NOT EXISTS(SELECT 1 FROM public.alunos WHERE id=p_context_id AND escola_id=p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 INSERT INTO internal.student_integrity_operation_reports AS r(escola_id,source,context_id,actor_id)
 VALUES(p_escola_id,p_source,v_context,auth.uid())
 ON CONFLICT(escola_id,source,context_id,actor_id) DO UPDATE SET occurrences=r.occurrences+1,last_seen_at=clock_timestamp()
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_report_block(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_report_block(uuid,text,uuid) TO authenticated;

-- The evidence adapter replaces this private hook after its table exists.
CREATE FUNCTION internal.student_integrity_evidence_summary(p_school uuid,p_case uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT '[]'::jsonb
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_evidence_summary(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_integrity_super_admin_list(p_after uuid DEFAULT NULL,p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role='super_admin') THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object('evidence',
   CASE WHEN q.origin='detected' THEN internal.student_integrity_evidence_summary(q.escola_id,q.id) ELSE '[]'::jsonb END) ORDER BY q.id),'[]'::jsonb) INTO v FROM (
   SELECT c.id,c.escola_id,c.left_id,c.right_id,c.reason,c.detected_at,c.checked_at,'detected'::text AS origin,NULL::text AS source,NULL::uuid AS context_id,NULL::bigint AS occurrences,
     a.numero_processo AS left_processo,b.numero_processo AS right_processo
   FROM internal.student_integrity_cases c
   LEFT JOIN public.alunos a ON a.id=c.left_id AND a.escola_id=c.escola_id
   LEFT JOIN public.alunos b ON b.id=c.right_id AND b.escola_id=c.escola_id
   WHERE c.status='open' AND (p_after IS NULL OR c.id>p_after)
   UNION ALL
   SELECT r.id,r.escola_id,NULL::uuid,NULL::uuid,'operation_report',r.last_seen_at,r.last_seen_at,'reported',r.source,nullif(r.context_id,'00000000-0000-0000-0000-000000000000'::uuid),r.occurrences,NULL::text,NULL::text
   FROM internal.student_integrity_operation_reports r WHERE (p_after IS NULL OR r.id>p_after)
   ORDER BY id LIMIT greatest(1,least(coalesce(p_limit,25),50))
 ) q;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_super_admin_list(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_super_admin_list(uuid,integer) TO authenticated;

-- Source: student_integrity_atomic_edit.sql
-- Candidate: atomic student/profile edit, after identity engine. No Auth login mutation.
CREATE FUNCTION public.student_integrity_edit(p_escola_id uuid,p_aluno_id uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_student public.alunos%ROWTYPE; v_new public.alunos%ROWTYPE; v_profile public.profiles%ROWTYPE; v_name_only boolean;
BEGIN
 IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_aluno_id IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('nome','nome_anterior','email','telefone','data_nascimento','sexo','bi_numero','tipo_documento','numero_documento','naturalidade','provincia','pai_nome','mae_nome','nif','endereco','encarregado_email','encarregado_relacao','responsavel','telefone_responsavel','responsavel_financeiro_nome','responsavel_financeiro_nif','mesmo_que_encarregado','status','documentos','campos_extras')) THEN RAISE EXCEPTION 'INVALID_PATCH' USING ERRCODE='22023'; END IF;
 v_name_only:=p_patch?'nome' AND (p_patch-ARRAY['nome','nome_anterior']::text[])='{}'::jsonb;
 IF NOT coalesce(public.user_has_role_in_school(p_escola_id,
   CASE WHEN v_name_only THEN ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro','admin_secretaria','admin_secretario','diretor']::text[] ELSE ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','financeiro']::text[] END),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 PERFORM internal.student_identity_fence(p_escola_id);
 SELECT * INTO v_student FROM public.alunos WHERE id=p_aluno_id AND escola_id=p_escola_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 IF p_patch?'status' AND coalesce(p_patch->>'status','') NOT IN ('ativo','inativo','suspenso','pendente','trancado','concluido','transferido','desistente') THEN RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE='22023'; END IF;
 IF v_student.profile_id IS NOT NULL AND (p_patch ?| ARRAY['nome','telefone','data_nascimento','sexo','bi_numero','naturalidade','provincia','nif','encarregado_relacao']) THEN
   SELECT * INTO v_profile FROM public.profiles WHERE user_id=v_student.profile_id FOR UPDATE;
   IF NOT FOUND OR v_profile.deleted_at IS NOT NULL OR v_profile.role::text<>'aluno' OR v_profile.escola_id IS DISTINCT FROM p_escola_id
     OR EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=v_student.profile_id AND (eu.escola_id<>p_escola_id OR eu.papel<>'aluno'))
     OR EXISTS(SELECT 1 FROM public.alunos other WHERE other.profile_id=v_student.profile_id AND other.id<>v_student.id)
   THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 END IF;
 -- Keep the existing audited name operation, but within this very same transaction.
 IF p_patch?'nome' THEN
   PERFORM public.corrigir_nome_aluno_balcao(p_aluno_id,p_escola_id,p_patch->>'nome',p_patch->>'nome_anterior');
 END IF;
 v_new:=jsonb_populate_record(NULL::public.alunos,p_patch-ARRAY['nome','nome_anterior']::text[]);
 IF (p_patch-ARRAY['nome','nome_anterior']::text[])<>'{}'::jsonb THEN
   UPDATE public.alunos a SET
    email=CASE WHEN p_patch ? 'email' THEN v_new.email ELSE a.email END,
    telefone=CASE WHEN p_patch ? 'telefone' THEN v_new.telefone ELSE a.telefone END,
    data_nascimento=CASE WHEN p_patch ? 'data_nascimento' THEN v_new.data_nascimento ELSE a.data_nascimento END,
    sexo=CASE WHEN p_patch ? 'sexo' THEN v_new.sexo ELSE a.sexo END,
    bi_numero=CASE WHEN p_patch ? 'bi_numero' THEN v_new.bi_numero ELSE a.bi_numero END,
    tipo_documento=CASE WHEN p_patch ? 'tipo_documento' THEN v_new.tipo_documento ELSE a.tipo_documento END,
    numero_documento=CASE WHEN p_patch ? 'numero_documento' THEN v_new.numero_documento ELSE a.numero_documento END,
    naturalidade=CASE WHEN p_patch ? 'naturalidade' THEN v_new.naturalidade ELSE a.naturalidade END,
    provincia=CASE WHEN p_patch ? 'provincia' THEN v_new.provincia ELSE a.provincia END,
    pai_nome=CASE WHEN p_patch ? 'pai_nome' THEN v_new.pai_nome ELSE a.pai_nome END,
    mae_nome=CASE WHEN p_patch ? 'mae_nome' THEN v_new.mae_nome ELSE a.mae_nome END,
    nif=CASE WHEN p_patch ? 'nif' THEN v_new.nif ELSE a.nif END,
    endereco=CASE WHEN p_patch ? 'endereco' THEN v_new.endereco ELSE a.endereco END,
    encarregado_email=CASE WHEN p_patch ? 'encarregado_email' THEN v_new.encarregado_email ELSE a.encarregado_email END,
    encarregado_relacao=CASE WHEN p_patch ? 'encarregado_relacao' THEN v_new.encarregado_relacao ELSE a.encarregado_relacao END,
    responsavel=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.responsavel END,
    telefone_responsavel=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.telefone_responsavel END,
    responsavel_financeiro_nome=CASE WHEN p_patch ? 'responsavel_financeiro_nome' THEN v_new.responsavel_financeiro_nome ELSE a.responsavel_financeiro_nome END,
    responsavel_financeiro_nif=CASE WHEN p_patch ? 'responsavel_financeiro_nif' THEN v_new.responsavel_financeiro_nif ELSE a.responsavel_financeiro_nif END,
    mesmo_que_encarregado=CASE WHEN p_patch ? 'mesmo_que_encarregado' THEN v_new.mesmo_que_encarregado ELSE a.mesmo_que_encarregado END,
    status=CASE WHEN p_patch ? 'status' THEN v_new.status ELSE a.status END,
    documentos=CASE WHEN p_patch ? 'documentos' THEN v_new.documentos ELSE a.documentos END,
    campos_extras=CASE WHEN p_patch ? 'campos_extras' THEN v_new.campos_extras ELSE a.campos_extras END,
    responsavel_nome=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.responsavel_nome END,
    encarregado_nome=CASE WHEN p_patch ? 'responsavel' THEN v_new.responsavel ELSE a.encarregado_nome END,
    responsavel_contato=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.responsavel_contato END,
    encarregado_telefone=CASE WHEN p_patch ? 'telefone_responsavel' THEN v_new.telefone_responsavel ELSE a.encarregado_telefone END
   WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id;
 END IF;
 -- Contact email on alunos is distinct from Auth login. Never overwrite profiles.email/email_auth.
 IF v_student.profile_id IS NOT NULL AND (p_patch ?| ARRAY['telefone','data_nascimento','sexo','bi_numero','naturalidade','provincia','nif','encarregado_relacao']) THEN
   UPDATE public.profiles p SET
    telefone=CASE WHEN p_patch?'telefone' THEN v_new.telefone ELSE p.telefone END,
    data_nascimento=CASE WHEN p_patch?'data_nascimento' THEN v_new.data_nascimento ELSE p.data_nascimento END,
    sexo=CASE WHEN p_patch?'sexo' THEN v_new.sexo ELSE p.sexo END,
    bi_numero=CASE WHEN p_patch?'bi_numero' THEN v_new.bi_numero ELSE p.bi_numero END,
    naturalidade=CASE WHEN p_patch?'naturalidade' THEN v_new.naturalidade ELSE p.naturalidade END,
    provincia=CASE WHEN p_patch?'provincia' THEN v_new.provincia ELSE p.provincia END,
    nif=CASE WHEN p_patch?'nif' THEN v_new.nif ELSE p.nif END,
    encarregado_relacao=CASE WHEN p_patch?'encarregado_relacao' THEN v_new.encarregado_relacao ELSE p.encarregado_relacao END
   WHERE p.user_id=v_student.profile_id AND p.escola_id=p_escola_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
 END IF;
 RETURN jsonb_build_object('ok',true,'id',p_aluno_id);
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_edit(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_edit(uuid,uuid,jsonb) TO authenticated;

-- Source: student_integrity_evidence.sql
-- Candidate after integrity engine. Evidence workflow, not a school reconciliation console.
CREATE TABLE internal.student_integrity_evidence (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES internal.student_integrity_cases(id),
 escola_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('identity','academic')),
 requested_by uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 response text CHECK(length(response)<=2000), document_reference text CHECK(length(document_reference)<=300),
 responded_by uuid, responded_at timestamptz,
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','received')),
 UNIQUE(case_id,kind),
 CHECK((status='requested' AND responded_at IS NULL AND responded_by IS NULL) OR
       (status='received' AND response IS NOT NULL AND responded_at IS NOT NULL AND responded_by IS NOT NULL))
);
ALTER TABLE internal.student_integrity_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_evidence FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION internal.student_integrity_evidence_summary(p_school uuid,p_case uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'status',e.status) ORDER BY e.kind),'[]'::jsonb)
 FROM internal.student_integrity_evidence e WHERE e.escola_id=p_school AND e.case_id=p_case
$$;
REVOKE ALL ON FUNCTION internal.student_integrity_evidence_summary(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_integrity_request_evidence(p_case_id uuid,p_kind text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_case internal.student_integrity_cases%ROWTYPE; v_id uuid; v_a text; v_b text;
BEGIN
 SELECT * INTO v_case FROM internal.student_integrity_cases WHERE id=p_case_id AND status='open' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CASE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM internal.identity_review_authorize(v_case.escola_id);
 IF NOT coalesce((p_kind='identity' AND v_case.reason IN ('identity_evidence','identity_and_academic_evidence')) OR
 (p_kind='academic' AND v_case.reason IN ('academic_evidence','identity_and_academic_evidence')),false) THEN
 RAISE EXCEPTION 'INVALID_EVIDENCE_KIND' USING ERRCODE='22023'; END IF;
 SELECT numero_processo INTO v_a FROM public.alunos WHERE escola_id=v_case.escola_id AND id=v_case.left_id;
 SELECT numero_processo INTO v_b FROM public.alunos WHERE escola_id=v_case.escola_id AND id=v_case.right_id;
 IF v_a IS NULL OR v_b IS NULL THEN RAISE EXCEPTION 'CASE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 INSERT INTO internal.student_integrity_evidence(case_id,escola_id,kind,requested_by)
 VALUES(v_case.id,v_case.escola_id,p_kind,auth.uid()) ON CONFLICT(case_id,kind) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN SELECT id INTO v_id FROM internal.student_integrity_evidence WHERE case_id=v_case.id AND kind=p_kind; RETURN v_id; END IF;
 INSERT INTO public.notifications(escola_id,target_role,tipo,titulo,mensagem,link_acao)
 VALUES(v_case.escola_id,'secretaria','student_evidence','Confirmação de dados',
 CASE WHEN p_kind='identity' THEN 'Confirme a identidade dos processos '||v_a||' e '||v_b||' com base no documento oficial.'
 ELSE 'Confirme a pauta original homologada dos processos '||v_a||' e '||v_b||'.' END,
 '/secretaria/integridade/evidencia/'||v_id::text);
 RETURN v_id;
END $$;

CREATE FUNCTION public.student_integrity_school_evidence(p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE e internal.student_integrity_evidence%ROWTYPE; c internal.student_integrity_cases%ROWTYPE;
BEGIN
 SELECT * INTO e FROM internal.student_integrity_evidence WHERE id=p_request_id;
 IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(e.escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']::text[]),false) THEN
 RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM internal.student_integrity_cases WHERE id=e.case_id AND escola_id=e.escola_id;
 RETURN jsonb_build_object('id',e.id,'kind',e.kind,'status',e.status,'response',e.response,'document_reference',e.document_reference,
 'processes',ARRAY[(SELECT numero_processo FROM public.alunos WHERE id=c.left_id AND escola_id=e.escola_id),(SELECT numero_processo FROM public.alunos WHERE id=c.right_id AND escola_id=e.escola_id)]);
END $$;

CREATE FUNCTION public.student_integrity_submit_evidence(p_request_id uuid,p_response text,p_document_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e internal.student_integrity_evidence%ROWTYPE;
BEGIN
 SELECT * INTO e FROM internal.student_integrity_evidence WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND OR auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(e.escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin','admin_secretaria','admin_secretario','diretor']::text[]),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 IF length(coalesce(btrim(p_response),'')) NOT BETWEEN 5 AND 2000 OR length(coalesce(btrim(p_document_reference),'')) NOT BETWEEN 3 AND 300 THEN RAISE EXCEPTION 'INVALID_EVIDENCE' USING ERRCODE='22023'; END IF;
 IF e.status='received' THEN
   IF e.response IS DISTINCT FROM btrim(p_response) OR e.document_reference IS DISTINCT FROM btrim(p_document_reference) THEN RAISE EXCEPTION 'EVIDENCE_ALREADY_RECEIVED' USING ERRCODE='P0001'; END IF;
   RETURN jsonb_build_object('ok',true,'id',e.id,'reused',true);
 END IF;
 UPDATE internal.student_integrity_evidence SET response=btrim(p_response),document_reference=btrim(p_document_reference),responded_by=auth.uid(),responded_at=clock_timestamp(),status='received' WHERE id=e.id;
 -- Received is not verified: the engine must not infer official grades or identity from text.
 RETURN jsonb_build_object('ok',true,'id',e.id);
END $$;

CREATE FUNCTION public.student_integrity_admin_evidence(p_case_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v_school uuid; v_result jsonb;
BEGIN
 SELECT escola_id INTO v_school FROM internal.student_integrity_cases WHERE id=p_case_id;
 PERFORM internal.identity_review_authorize(v_school);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,'status',status,'response',response,'document_reference',document_reference,'responded_at',responded_at) ORDER BY requested_at),'[]'::jsonb) INTO v_result
 FROM internal.student_integrity_evidence WHERE case_id=p_case_id AND escola_id=v_school;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_request_evidence(uuid,text),public.student_integrity_school_evidence(uuid),public.student_integrity_submit_evidence(uuid,text,text),public.student_integrity_admin_evidence(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_request_evidence(uuid,text),public.student_integrity_school_evidence(uuid),public.student_integrity_submit_evidence(uuid,text,text),public.student_integrity_admin_evidence(uuid) TO authenticated;

-- Source: student_integrity_auth.sql
-- Candidate: durable registration and Auth provisioning through existing outbox.
CREATE TABLE internal.student_integrity_auth_requests (
 event_id uuid PRIMARY KEY REFERENCES public.outbox_events(id) ON DELETE RESTRICT,
 escola_id uuid NOT NULL, aluno_id uuid NOT NULL UNIQUE REFERENCES public.alunos(id) ON DELETE RESTRICT,
 email text NOT NULL, actor_id uuid NOT NULL, bound_user_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), bound_at timestamptz
);
ALTER TABLE internal.student_integrity_auth_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_integrity_auth_requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.student_integrity_register(p_escola_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_request uuid; v_payload public.alunos%ROWTYPE; v_plan text; v_max integer; v_email text; v_existing public.alunos%ROWTYPE;
BEGIN
 PERFORM internal.identity_school_authorize(p_escola_id);
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('nome','email','data_nascimento','sexo','bi_numero','naturalidade','provincia','responsavel_nome','responsavel_contato','encarregado_relacao')) THEN RAISE EXCEPTION 'INVALID_REGISTRATION' USING ERRCODE='22023'; END IF;
 v_email:=lower(btrim(p_payload->>'email'));
 IF v_email IS NULL OR length(v_email)>254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN RAISE EXCEPTION 'INVALID_EMAIL' USING ERRCODE='22023'; END IF;
 v_payload:=jsonb_populate_record(NULL::public.alunos,p_payload);
 IF v_payload.nome IS NULL OR length(btrim(v_payload.nome)) NOT BETWEEN 1 AND 160 OR (v_payload.sexo IS NOT NULL AND v_payload.sexo NOT IN ('M','F','O','N')) THEN RAISE EXCEPTION 'INVALID_REGISTRATION' USING ERRCODE='22023'; END IF;
 PERFORM internal.student_identity_fence(p_escola_id);
 v_id:=internal.student_identity_resolve(p_escola_id,v_payload.nome,v_payload.data_nascimento,v_payload.bi_numero,NULL,NULL);
 IF v_id IS NOT NULL THEN
   SELECT * INTO v_existing FROM public.alunos WHERE escola_id=p_escola_id AND id=v_id;
   IF v_payload.data_nascimento IS NULL OR v_existing.data_nascimento IS DISTINCT FROM v_payload.data_nascimento THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
   SELECT event_id INTO v_request FROM internal.student_integrity_auth_requests WHERE escola_id=p_escola_id AND aluno_id=v_id AND email=v_email AND bound_at IS NULL;
   RETURN jsonb_build_object('ok',true,'id',v_id,'reused',true,'event_id',v_request);
 END IF;
 SELECT lower(btrim(plano_atual::text)) INTO v_plan FROM public.escolas WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT max_alunos INTO v_max FROM public.app_plan_limits WHERE plan::text=CASE WHEN v_plan IN ('essencial','profissional','premium') THEN v_plan ELSE 'essencial' END;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLAN_CONFIG_UNAVAILABLE' USING ERRCODE='P0001'; END IF;
 IF v_max IS NOT NULL AND (SELECT count(*) FROM public.alunos WHERE escola_id=p_escola_id AND deleted_at IS NULL)>=v_max THEN RAISE EXCEPTION 'PLAN_LIMIT' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.alunos(escola_id,nome,email,data_nascimento,sexo,bi_numero,naturalidade,provincia,responsavel_nome,responsavel_contato,encarregado_relacao)
 VALUES(p_escola_id,btrim(v_payload.nome),v_email,v_payload.data_nascimento,v_payload.sexo,v_payload.bi_numero,v_payload.naturalidade,v_payload.provincia,v_payload.responsavel_nome,v_payload.responsavel_contato,v_payload.encarregado_relacao)
 RETURNING id INTO v_id;
 INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload,tenant_scope)
 VALUES(p_escola_id,'auth_provision_student_registration','student-registration:'||v_id,'student-registration:'||v_id,jsonb_build_object('aluno_id',v_id),'k12')
 RETURNING id INTO v_request;
 INSERT INTO internal.student_integrity_auth_requests(event_id,escola_id,aluno_id,email,actor_id) VALUES(v_request,p_escola_id,v_id,v_email,auth.uid());
 RETURN jsonb_build_object('ok',true,'id',v_id,'reused',false,'event_id',v_request);
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_register(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_register(uuid,jsonb) TO authenticated;

-- Service worker only; do not trust a user supplied email or arbitrary user_id.
CREATE FUNCTION public.student_integrity_auth_context(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r internal.student_integrity_auth_requests%ROWTYPE; a public.alunos%ROWTYPE; v_ids uuid[];
BEGIN
 SELECT * INTO r FROM internal.student_integrity_auth_requests WHERE event_id=p_event_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUEST_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 SELECT * INTO a FROM public.alunos WHERE id=r.aluno_id AND escola_id=r.escola_id AND deleted_at IS NULL;
 IF NOT FOUND OR lower(btrim(a.email)) IS DISTINCT FROM r.email THEN RAISE EXCEPTION 'AUTH_REQUEST_STALE' USING ERRCODE='P0001'; END IF;
 SELECT array_agg(u.id) INTO v_ids FROM auth.users u WHERE u.raw_app_meta_data->>'student_integrity_event_id'=p_event_id::text
 AND u.raw_app_meta_data->>'student_integrity_aluno_id'=a.id::text AND lower(u.email)=r.email AND u.deleted_at IS NULL;
 IF coalesce(cardinality(v_ids),0)>1 OR (a.profile_id IS NOT NULL AND a.profile_id IS DISTINCT FROM v_ids[1]) OR (a.usuario_auth_id IS NOT NULL AND a.usuario_auth_id IS DISTINCT FROM v_ids[1]) THEN
 RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 RETURN jsonb_build_object('email',r.email,'aluno_id',a.id,'escola_id',r.escola_id,'nome',a.nome,'user_id',v_ids[1],'bound',r.bound_at IS NOT NULL);
END $$;

CREATE FUNCTION public.student_integrity_auth_bind(p_event_id uuid,p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r internal.student_integrity_auth_requests%ROWTYPE; a public.alunos%ROWTYPE; p public.profiles%ROWTYPE; v jsonb;
BEGIN
 SELECT * INTO r FROM internal.student_integrity_auth_requests WHERE event_id=p_event_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUEST_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM internal.student_identity_fence(r.escola_id);
 SELECT * INTO a FROM public.alunos WHERE escola_id=r.escola_id AND id=r.aluno_id AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUEST_STALE' USING ERRCODE='P0001'; END IF;
 -- The real GoTrue trigger creates an unassigned encarregado profile before bind.
 -- Lock the Auth user first; the profile role trigger also updates this row.
 PERFORM 1 FROM auth.users WHERE id=p_user_id FOR UPDATE;
 v:=public.student_integrity_auth_context(p_event_id);
 IF p_user_id IS NULL OR (v->>'user_id')::uuid IS DISTINCT FROM p_user_id
    OR (r.bound_user_id IS NOT NULL AND r.bound_user_id IS DISTINCT FROM p_user_id) THEN
   RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001';
 END IF;
 IF EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p_user_id AND (eu.escola_id IS DISTINCT FROM r.escola_id OR eu.papel IS DISTINCT FROM 'aluno' OR eu.tenant_type IS DISTINCT FROM 'k12'))
 OR EXISTS(SELECT 1 FROM public.alunos other WHERE other.id<>a.id AND (other.profile_id=p_user_id OR other.usuario_auth_id=p_user_id)) THEN RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 SELECT * INTO p FROM public.profiles WHERE user_id=p_user_id FOR UPDATE;
 IF FOUND THEN
   IF p.deleted_at IS NOT NULL OR p.global_role IS NOT NULL OR lower(btrim(p.email)) IS DISTINCT FROM r.email THEN
     RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001';
   END IF;
   IF p.role::text='encarregado' AND p.escola_id IS NULL AND p.current_escola_id IS NULL
      AND p.onboarding_finalizado IS FALSE AND r.bound_at IS NULL
      AND a.profile_id IS NULL AND a.usuario_auth_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.user_id=p_user_id)
      AND NOT EXISTS(SELECT 1 FROM public.teachers t WHERE t.profile_id=p_user_id) THEN
     UPDATE public.profiles SET role='aluno',escola_id=r.escola_id,current_escola_id=r.escola_id
      WHERE user_id=p_user_id;
   ELSIF p.role::text IS DISTINCT FROM 'aluno' OR p.escola_id IS DISTINCT FROM r.escola_id
      OR (p.current_escola_id IS NOT NULL AND p.current_escola_id IS DISTINCT FROM r.escola_id) THEN
     RAISE EXCEPTION 'AUTH_IDENTITY_CONFLICT' USING ERRCODE='P0001';
   END IF;
 ELSE
   INSERT INTO public.profiles(user_id,email,nome,role,escola_id,current_escola_id)
   VALUES(p_user_id,r.email,a.nome,'aluno',r.escola_id,r.escola_id);
 END IF;
 INSERT INTO public.escola_users(escola_id,user_id,papel,tenant_type)
 VALUES(r.escola_id,p_user_id,'aluno','k12') ON CONFLICT(escola_id,user_id) DO NOTHING;
 UPDATE public.alunos SET profile_id=p_user_id,usuario_auth_id=p_user_id WHERE id=a.id AND escola_id=r.escola_id;
 UPDATE internal.student_integrity_auth_requests SET bound_user_id=p_user_id,bound_at=coalesce(bound_at,clock_timestamp()) WHERE event_id=p_event_id;
 RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_auth_context(uuid),public.student_integrity_auth_bind(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_auth_context(uuid),public.student_integrity_auth_bind(uuid,uuid) TO service_role;

-- Source: student_integrity_outbox_ownership.sql
-- Only claim events this SQL worker can actually handle. No replay of historical sent events.
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.process_outbox_batch_p0_v2(integer,integer)'::regprocedure) IS DISTINCT FROM '5ecdf92447bf58f5b057f3a64af9c81d' THEN RAISE EXCEPTION 'OUTBOX_WORKER_BASE_DRIFT'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.process_outbox_batch_p0_v2(p_batch_size integer DEFAULT 20, p_max_retries integer DEFAULT 5)
 RETURNS TABLE(processed_count integer, failed_count integer)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_now timestamptz := now();
  v_processed integer := 0;
  v_failed integer := 0;
  v_row record;
BEGIN
  FOR v_row IN
    WITH claimed AS (
      UPDATE public.outbox_events oe
      SET
        status = 'processing'::public.outbox_status,
        locked_at = v_now,
        locked_by = 'db_worker_' || pg_backend_pid()::text,
        attempts = oe.attempts + 1
      WHERE oe.id IN (
        SELECT oe2.id
        FROM public.outbox_events oe2
        WHERE oe2.status IN ('pending'::public.outbox_status, 'failed'::public.outbox_status)
          AND oe2.next_attempt_at <= v_now
          AND oe2.attempts < p_max_retries
          AND oe2.event_type IN ('pagamento_registrado','nota_lancada','presenca_lancada','matricula_criada')
        ORDER BY
          CASE oe2.event_type
            WHEN 'pagamento_registrado' THEN 1
            WHEN 'matricula_criada' THEN 3
            ELSE 4
          END,
          oe2.created_at
        LIMIT p_batch_size
        FOR UPDATE SKIP LOCKED
      )
      RETURNING oe.id, oe.escola_id, oe.event_type, oe.payload
    )
    SELECT * FROM claimed
  LOOP
    BEGIN
      IF v_row.event_type = 'pagamento_registrado' THEN
        PERFORM public.update_financeiro_from_pagamento(
          jsonb_build_object(
            'id',v_row.id,
            'escola_id',v_row.escola_id,
            'event_type',v_row.event_type,
            'payload',v_row.payload
          )
        );
      ELSIF v_row.event_type = 'nota_lancada' THEN
        PERFORM public.update_pedagogico_from_nota(
          jsonb_build_object(
            'id',v_row.id,
            'escola_id',v_row.escola_id,
            'event_type',v_row.event_type,
            'payload',v_row.payload
          )
        );
      ELSIF v_row.event_type = 'presenca_lancada' THEN
        PERFORM public.update_secretaria_from_presenca(
          jsonb_build_object(
            'id',v_row.id,
            'escola_id',v_row.escola_id,
            'event_type',v_row.event_type,
            'payload',v_row.payload
          )
        );
      ELSIF v_row.event_type = 'matricula_criada' THEN
        PERFORM public.update_secretaria_from_matricula(
          jsonb_build_object(
            'id',v_row.id,
            'escola_id',v_row.escola_id,
            'event_type',v_row.event_type,
            'payload',v_row.payload
          )
        );
      END IF;

      UPDATE public.outbox_events
      SET status='sent'::public.outbox_status,
          processed_at=v_now,
          locked_at=NULL,
          locked_by=NULL,
          last_error=NULL
      WHERE id=v_row.id;

      v_processed := v_processed+1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.outbox_events
      SET
        status=CASE
          WHEN attempts >= p_max_retries THEN 'dead'::public.outbox_status
          ELSE 'failed'::public.outbox_status
        END,
        next_attempt_at=v_now + (INTERVAL '10 seconds' * power(2,GREATEST(attempts,1))),
        locked_at=NULL,
        locked_by=NULL,
        last_error=SQLERRM
      WHERE id=v_row.id;

      v_failed := v_failed+1;
    END;
  END LOOP;

  RETURN QUERY SELECT v_processed,v_failed;
END;
$function$;

-- Source: student_integrity_financial_diagnosis.sql
-- Candidate: financial reconciliation diagnosis, deliberately non-mutating.
-- Ledger and issued receipts retain their original legal identities.
CREATE FUNCTION public.student_integrity_financial_diagnosis(p_case_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE c internal.student_integrity_cases%ROWTYPE; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role::text='super_admin') THEN
 RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM internal.student_integrity_cases WHERE id=p_case_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CASE_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 WITH pupils AS (SELECT unnest(ARRAY[c.left_id,c.right_id]) id),
 totals AS (
 SELECT p.id,
 (SELECT count(*) FROM public.mensalidades m WHERE m.escola_id=c.escola_id AND m.aluno_id=p.id) monthly_count,
 (SELECT count(*) FROM public.pagamentos x WHERE x.escola_id=c.escola_id AND x.aluno_id=p.id) payment_count,
 (SELECT coalesce(sum(x.valor_pago),0) FROM public.pagamentos x WHERE x.escola_id=c.escola_id AND x.aluno_id=p.id AND x.status IN ('settled','concluido','pago')) settled_amount,
 (SELECT count(*) FROM public.financeiro_ledger l WHERE l.escola_id=c.escola_id AND l.aluno_id=p.id) ledger_count,
 (SELECT count(*) FROM public.documentos_emitidos d WHERE d.escola_id=c.escola_id AND d.aluno_id=p.id AND d.tipo::text='recibo' AND d.revoked_at IS NULL) receipt_count
 FROM pupils p
 )
 SELECT jsonb_build_object('accounts',jsonb_agg(to_jsonb(t) ORDER BY t.id),
 'overlapping_competences',(SELECT count(*) FROM public.mensalidades a JOIN public.mensalidades b ON b.escola_id=a.escola_id AND b.ano_referencia=a.ano_referencia AND b.mes_referencia=a.mes_referencia WHERE a.escola_id=c.escola_id AND a.aluno_id=c.left_id AND b.aluno_id=c.right_id),
 'shared_external_payment_references',(SELECT count(*) FROM public.pagamentos a JOIN public.pagamentos b ON b.escola_id=a.escola_id AND a.transacao_id_externo=b.transacao_id_externo WHERE a.escola_id=c.escola_id AND a.aluno_id=c.left_id AND b.aluno_id=c.right_id AND nullif(btrim(a.transacao_id_externo),'') IS NOT NULL),
 'mode','diagnostic_only') INTO v_result FROM totals t;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.student_integrity_financial_diagnosis(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.student_integrity_financial_diagnosis(uuid) TO authenticated;

COMMIT;
