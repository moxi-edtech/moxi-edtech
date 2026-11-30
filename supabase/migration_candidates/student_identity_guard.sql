-- CANDIDATE ONLY: generate ordered migration with Supabase CLI and validate on disposable DB.
-- No production changes. All checks operate within a school.
BEGIN;
CREATE SCHEMA IF NOT EXISTS internal;
CREATE TABLE internal.student_identity_write_fence (
  escola_id uuid PRIMARY KEY,
  version bigint NOT NULL DEFAULT 0
);
ALTER TABLE internal.student_identity_write_fence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.student_identity_write_fence FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.student_identity_doc(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = '' AS $$
  SELECT nullif(pg_catalog.regexp_replace(pg_catalog.upper(p COLLATE "C"), '[^A-Z0-9]', '', 'g'), '')
$$;
CREATE FUNCTION internal.student_identity_name(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = '' AS $$
  SELECT nullif(pg_catalog.regexp_replace(pg_catalog.translate(pg_catalog.lower(p), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^[:alnum:]]', '', 'g'), '')
$$;
-- Pure normalization functions have no access to tables.
REVOKE ALL ON FUNCTION internal.student_identity_doc(text), internal.student_identity_name(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION internal.student_identity_doc(text), internal.student_identity_name(text) TO authenticated, service_role;

-- These are intentionally non-unique: existing duplicates must survive installation for review.
CREATE INDEX idx_student_identity_bi ON public.alunos(escola_id, internal.student_identity_doc(bi_numero));
CREATE INDEX idx_student_identity_document ON public.alunos(escola_id, internal.student_identity_doc(numero_documento));
CREATE INDEX idx_student_identity_name_birth ON public.alunos(escola_id, internal.student_identity_name(coalesce(nome, nome_completo)), data_nascimento);

CREATE FUNCTION internal.student_identity_fence(p_escola_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  IF p_escola_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_SCHOOL_REQUIRED' USING ERRCODE='22023'; END IF;
  -- A real row update, not a check-then-insert race or advisory lock alone.
  -- READ COMMITTED sees prior committed writers; stronger isolation fails with serialization error.
  INSERT INTO internal.student_identity_write_fence AS f(escola_id, version) VALUES(p_escola_id, 1)
  ON CONFLICT(escola_id) DO UPDATE SET version = f.version + 1;
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_fence(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.student_identity_candidates(p_escola_id uuid, p_nome text, p_birth date, p_bi text, p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id
    AND internal.student_identity_doc(a.bi_numero) IN (internal.student_identity_doc(p_bi),internal.student_identity_doc(p_doc))
  UNION
  SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id
    AND internal.student_identity_doc(a.numero_documento) IN (internal.student_identity_doc(p_bi),internal.student_identity_doc(p_doc))
  UNION
  SELECT a.id FROM public.alunos a WHERE a.escola_id=p_escola_id
    AND internal.student_identity_name(coalesce(a.nome,a.nome_completo))=internal.student_identity_name(p_nome)
    AND a.data_nascimento=p_birth
$$;
REVOKE ALL ON FUNCTION internal.student_identity_candidates(uuid,text,date,text,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.student_identity_resolve(p_escola_id uuid, p_nome text, p_birth date, p_bi text, p_doc text, p_explicit_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE
  v_ids uuid[];
  v_aluno public.alunos%ROWTYPE;
  v_bi text := internal.student_identity_doc(p_bi);
  v_doc text := internal.student_identity_doc(p_doc);
  v_name text := internal.student_identity_name(p_nome);
  v_known text[];
BEGIN
  PERFORM internal.student_identity_fence(p_escola_id);
  IF v_name IS NULL OR (p_birth IS NULL AND v_bi IS NULL AND v_doc IS NULL) THEN
    RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
  END IF;
  SELECT pg_catalog.array_agg(c.aluno_id ORDER BY c.aluno_id) INTO v_ids
  FROM internal.student_identity_candidates(p_escola_id,p_nome,p_birth,p_bi,p_doc) c;
  IF coalesce(pg_catalog.cardinality(v_ids),0)>1 THEN
    RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
  END IF;
  IF coalesce(pg_catalog.cardinality(v_ids),0)=0 THEN
    IF p_explicit_id IS NOT NULL THEN RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001'; END IF;
    RETURN NULL;
  END IF;
  IF p_explicit_id IS NOT NULL AND p_explicit_id<>v_ids[1] THEN
    RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
  END IF;
  SELECT * INTO STRICT v_aluno FROM public.alunos a WHERE a.escola_id=p_escola_id AND a.id=v_ids[1] FOR UPDATE;
  v_known := pg_catalog.array_remove(ARRAY[internal.student_identity_doc(v_aluno.bi_numero),internal.student_identity_doc(v_aluno.numero_documento)],NULL);
  IF v_aluno.deleted_at IS NOT NULL
    OR v_name IS DISTINCT FROM internal.student_identity_name(coalesce(v_aluno.nome,v_aluno.nome_completo))
    OR (p_birth IS NOT NULL AND v_aluno.data_nascimento IS NOT NULL AND p_birth<>v_aluno.data_nascimento)
    OR (v_bi IS NULL AND v_doc IS NULL)
    OR (v_bi IS NOT NULL AND NOT (v_bi=ANY(v_known)))
    OR (v_doc IS NOT NULL AND NOT (v_doc=ANY(v_known))) THEN
    RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
  END IF;
  RETURN v_aluno.id;
END $$;
REVOKE ALL ON FUNCTION internal.student_identity_resolve(uuid,text,date,text,text,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION internal.guard_student_identity_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE
  v_old_docs text[] := ARRAY[]::text[];
  v_old_name text;
  v_old_birth date;
  v_new_bi text := internal.student_identity_doc(NEW.bi_numero);
  v_new_doc text := internal.student_identity_doc(NEW.numero_documento);
  v_new_name text := internal.student_identity_name(coalesce(NEW.nome,NEW.nome_completo));
  v_check_bi text;
  v_check_doc text;
  v_check_name text;
  v_check_birth date;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.escola_id IS DISTINCT FROM OLD.escola_id THEN
      RAISE EXCEPTION 'IDENTITY_SCHOOL_IMMUTABLE' USING ERRCODE='P0001';
    END IF;
    v_old_docs := pg_catalog.array_remove(ARRAY[internal.student_identity_doc(OLD.bi_numero),internal.student_identity_doc(OLD.numero_documento)],NULL);
    v_old_name := internal.student_identity_name(coalesce(OLD.nome,OLD.nome_completo));
    v_old_birth := OLD.data_nascimento;
    IF NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at
      AND v_new_name IS NOT DISTINCT FROM v_old_name AND NEW.data_nascimento IS NOT DISTINCT FROM v_old_birth
      AND internal.student_identity_doc(NEW.bi_numero) IS NOT DISTINCT FROM internal.student_identity_doc(OLD.bi_numero)
      AND internal.student_identity_doc(NEW.numero_documento) IS NOT DISTINCT FROM internal.student_identity_doc(OLD.numero_documento) THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM internal.student_identity_fence(NEW.escola_id);
  -- Preserve pre-existing conflicts on unrelated edits; reject only newly claimed identity keys.
  IF v_new_bi IS NOT NULL AND NOT (v_new_bi=ANY(v_old_docs)) THEN v_check_bi:=NEW.bi_numero; END IF;
  IF v_new_doc IS NOT NULL AND NOT (v_new_doc=ANY(v_old_docs)) THEN v_check_doc:=NEW.numero_documento; END IF;
  IF v_new_name IS DISTINCT FROM v_old_name OR NEW.data_nascimento IS DISTINCT FROM v_old_birth THEN
    v_check_name:=coalesce(NEW.nome,NEW.nome_completo); v_check_birth:=NEW.data_nascimento;
  END IF;
  IF EXISTS(SELECT 1 FROM internal.student_identity_candidates(NEW.escola_id,v_check_name,v_check_birth,v_check_bi,v_check_doc) c WHERE c.aluno_id<>NEW.id) THEN
    RAISE EXCEPTION 'IDENTITY_REVIEW_REQUIRED' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_student_identity_write() FROM PUBLIC, anon, authenticated, service_role;
-- AFTER sees the final values after existing nome/profile synchronization; an exception rolls back the write.
CREATE TRIGGER trg_student_identity_write_guard
AFTER INSERT OR UPDATE OF escola_id,nome,nome_completo,data_nascimento,bi_numero,numero_documento,deleted_at
ON public.alunos FOR EACH ROW EXECUTE FUNCTION internal.guard_student_identity_write();

COMMIT;
