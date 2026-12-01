-- Migration candidate; activate after the PostgreSQL contract and full-schema review.
-- Preserve existing rows. The guard runs only on new or materially changed operations.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA IF NOT EXISTS internal;
CREATE TABLE internal.archived_student_identity_fence (
 escola_id uuid PRIMARY KEY, version bigint NOT NULL DEFAULT 0
);
ALTER TABLE internal.archived_student_identity_fence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON internal.archived_student_identity_fence FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.archived_student_doc(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT nullif(regexp_replace(upper(p_value),'[^A-Z0-9]','','g'),'')
$$;
CREATE FUNCTION internal.archived_student_name(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT nullif(regexp_replace(translate(lower(p_value),'áàâãäéèêëíìîïóòôõöúùûüçñ','aaaaaeeeeiiiiooooouuuucn'),'[^a-z0-9]','','g'),'')
$$;
REVOKE ALL ON FUNCTION internal.archived_student_doc(text),internal.archived_student_name(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX idx_archived_identity_name_birth ON public.alunos(escola_id,internal.archived_student_name(coalesce(nullif(btrim(nome),''),nome_completo)),data_nascimento);
CREATE INDEX idx_archived_identity_bi ON public.alunos(escola_id,internal.archived_student_doc(bi_numero)) WHERE bi_numero IS NOT NULL;
CREATE INDEX idx_archived_identity_doc ON public.alunos(escola_id,internal.archived_student_doc(numero_documento)) WHERE numero_documento IS NOT NULL;

-- A real version write, not only an advisory lock: an older REPEATABLE READ
-- snapshot cannot silently pass a concurrent identity change.
CREATE FUNCTION internal.archived_identity_fence(p_school uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path='' AS $$
 INSERT INTO internal.archived_student_identity_fence AS f(escola_id,version)
 VALUES(p_school,1) ON CONFLICT(escola_id) DO UPDATE SET version=f.version+1
$$;
REVOKE ALL ON FUNCTION internal.archived_identity_fence(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.archived_identity_fence_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.nome,NEW.nome_completo,NEW.data_nascimento,NEW.bi_numero,NEW.numero_documento,NEW.deleted_at)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.nome,OLD.nome_completo,OLD.data_nascimento,OLD.bi_numero,OLD.numero_documento,OLD.deleted_at) THEN RETURN NEW; END IF;
   IF NEW.escola_id IS DISTINCT FROM OLD.escola_id THEN
     IF OLD.escola_id IS NOT NULL AND NEW.escola_id IS NOT NULL THEN
       PERFORM internal.archived_identity_fence(least(OLD.escola_id,NEW.escola_id));
       PERFORM internal.archived_identity_fence(greatest(OLD.escola_id,NEW.escola_id));
     ELSIF OLD.escola_id IS NOT NULL THEN PERFORM internal.archived_identity_fence(OLD.escola_id);
     ELSIF NEW.escola_id IS NOT NULL THEN PERFORM internal.archived_identity_fence(NEW.escola_id); END IF;
     RETURN NEW;
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN
   IF OLD.escola_id IS NOT NULL THEN PERFORM internal.archived_identity_fence(OLD.escola_id); END IF;
   RETURN OLD;
 END IF;
 IF NEW.escola_id IS NOT NULL THEN PERFORM internal.archived_identity_fence(NEW.escola_id); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.archived_identity_fence_trigger() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_identity_fence AFTER INSERT OR UPDATE OR DELETE ON public.alunos FOR EACH ROW EXECUTE FUNCTION internal.archived_identity_fence_trigger();

-- Same school only. A match is a conflict requiring review, NOT a merge proof.
CREATE FUNCTION internal.archived_identity_matches(p_school uuid,p_student uuid,p_name text,p_birth date,p_bi text,p_doc text)
RETURNS TABLE(aluno_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT a.id FROM public.alunos a
 WHERE a.escola_id=p_school AND a.id<>p_student AND p_birth IS NOT NULL
 AND a.data_nascimento=p_birth AND internal.archived_student_name(coalesce(nullif(btrim(a.nome),''),a.nome_completo))=internal.archived_student_name(p_name)
 UNION
 SELECT a.id FROM public.alunos a WHERE a.escola_id=p_school AND a.id<>p_student AND a.bi_numero IS NOT NULL
 AND internal.archived_student_doc(a.bi_numero) IN (internal.archived_student_doc(p_bi),internal.archived_student_doc(p_doc))
 UNION
 SELECT a.id FROM public.alunos a WHERE a.escola_id=p_school AND a.id<>p_student AND a.numero_documento IS NOT NULL
 AND internal.archived_student_doc(a.numero_documento) IN (internal.archived_student_doc(p_bi),internal.archived_student_doc(p_doc))
$$;
REVOKE ALL ON FUNCTION internal.archived_identity_matches(uuid,uuid,text,date,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Prevent new duplicate keys, including restoration of an archived duplicate.
-- Existing conflicts can still be corrected or archived; no forced bulk edits.
CREATE FUNCTION internal.guard_new_student_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' AS $$
DECLARE v_bi text; v_doc text; v_name text; v_birth date;
BEGIN
 IF NEW.escola_id IS NULL THEN RAISE EXCEPTION 'IDENTITY_SCHOOL_REQUIRED' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' THEN
   IF NEW.id IS DISTINCT FROM OLD.id OR NEW.escola_id IS DISTINCT FROM OLD.escola_id THEN
     RAISE EXCEPTION 'IDENTITY_SCHOOL_IMMUTABLE' USING ERRCODE='23514';
   END IF;
   IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL AND (NEW.nome,NEW.nome_completo,NEW.data_nascimento,NEW.bi_numero,NEW.numero_documento) IS NOT DISTINCT FROM (OLD.nome,OLD.nome_completo,OLD.data_nascimento,OLD.bi_numero,OLD.numero_documento) THEN RETURN NEW; END IF;
   IF internal.archived_student_doc(NEW.bi_numero) IS DISTINCT FROM internal.archived_student_doc(OLD.bi_numero)
      THEN v_bi:=NEW.bi_numero; END IF;
   IF internal.archived_student_doc(NEW.numero_documento) IS DISTINCT FROM internal.archived_student_doc(OLD.numero_documento)
      THEN v_doc:=NEW.numero_documento; END IF;
   IF internal.archived_student_name(coalesce(nullif(btrim(NEW.nome),''),NEW.nome_completo))
      IS DISTINCT FROM internal.archived_student_name(coalesce(nullif(btrim(OLD.nome),''),OLD.nome_completo))
      OR NEW.data_nascimento IS DISTINCT FROM OLD.data_nascimento THEN
     v_name:=coalesce(nullif(btrim(NEW.nome),''),NEW.nome_completo); v_birth:=NEW.data_nascimento;
   END IF;
 END IF;
 IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL) THEN
   v_bi:=NEW.bi_numero; v_doc:=NEW.numero_documento;
   v_name:=coalesce(nullif(btrim(NEW.nome),''),NEW.nome_completo); v_birth:=NEW.data_nascimento;
 END IF;
 IF internal.archived_student_doc(v_bi) IS NULL AND internal.archived_student_doc(v_doc) IS NULL
    AND (v_birth IS NULL OR internal.archived_student_name(v_name) IS NULL) THEN RETURN NEW; END IF;
 -- Same fence used by all identity writes and the archived financial/academic guard.
 PERFORM internal.archived_identity_fence(NEW.escola_id);
 IF EXISTS(SELECT 1 FROM internal.archived_identity_matches(NEW.escola_id,NEW.id,v_name,v_birth,v_bi,v_doc)) THEN
   RAISE LOG 'STUDENT_IDENTITY_CONFLICT school=% student=%',NEW.escola_id,NEW.id;
   RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_new_student_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_guard_new_student_identity AFTER INSERT OR UPDATE ON public.alunos FOR EACH ROW EXECUTE FUNCTION internal.guard_new_student_identity();

-- Only a uniquely matching active identity with corroborating name, birth and
-- supplied document(s), or an already explicit valid link, is reusable.
-- Never pick a candidate using LIMIT 1 or matching email.
CREATE FUNCTION internal.resolve_student_identity(p_school uuid,p_name text,p_birth date,p_bi text,p_doc text,p_explicit uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE a public.alunos%ROWTYPE; v_ids uuid[]; v_name text:=internal.archived_student_name(p_name);
 v_bi text:=internal.archived_student_doc(p_bi); v_doc text:=internal.archived_student_doc(p_doc); v_known text[];
BEGIN
 IF p_school IS NULL OR v_name IS NULL THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 PERFORM internal.archived_identity_fence(p_school);
 SELECT array_agg(c.aluno_id ORDER BY c.aluno_id) INTO v_ids
 FROM internal.archived_identity_matches(p_school,'00000000-0000-0000-0000-000000000000'::uuid,p_name,p_birth,p_bi,p_doc) c;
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
   FROM internal.archived_identity_matches(p_school,'00000000-0000-0000-0000-000000000000'::uuid,NULL,NULL,p_bi,p_doc) c;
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
   OR EXISTS(SELECT 1 FROM internal.archived_identity_matches(p_school,a.id,NULL,NULL,p_bi,p_doc))
 THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
 RETURN a.id;
END $$;
REVOKE ALL ON FUNCTION internal.resolve_student_identity(uuid,text,date,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_archived_student_write(p_school uuid,p_student uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE a public.alunos%ROWTYPE;
BEGIN
 IF p_student IS NULL OR p_school IS NULL THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISSING' USING ERRCODE='23514'; END IF;
 -- FOR SHARE serializes against deletion/archival and changes in identity.
 -- Active students do not touch the per-school write fence.
 SELECT * INTO a FROM public.alunos WHERE id=p_student AND escola_id=p_school FOR SHARE;
 IF NOT FOUND OR a.escola_id IS NULL THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
 IF a.deleted_at IS NULL THEN RETURN; END IF;
 PERFORM internal.archived_identity_fence(a.escola_id);
 IF EXISTS(SELECT 1 FROM internal.archived_identity_matches(a.escola_id,a.id,coalesce(nullif(btrim(a.nome),''),a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento)) THEN
   -- Any INSERT here would be rolled back with the exception. Log only a
   -- structured internal error; expose live candidates to support separately.
   RAISE LOG 'ARCHIVED_STUDENT_IDENTITY_CONFLICT school=% student=%',a.escola_id,a.id;
   RAISE EXCEPTION 'ARCHIVED_STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001';
 END IF;
END $$;
REVOKE ALL ON FUNCTION internal.assert_archived_student_write(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.assert_archived_enrollment_write(p_school uuid,p_enrollment uuid,p_student uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE;
BEGIN
 SELECT * INTO m FROM public.matriculas WHERE id=p_enrollment AND (p_school IS NULL OR escola_id=p_school) FOR SHARE;
 IF NOT FOUND OR (p_student IS NOT NULL AND m.aluno_id IS DISTINCT FROM p_student) THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
 PERFORM internal.assert_archived_student_write(m.escola_id,m.aluno_id);
END $$;
REVOKE ALL ON FUNCTION internal.assert_archived_enrollment_write(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.guard_archived_payment_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.mensalidades%ROWTYPE; i public.pagamento_intents%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.aluno_id,NEW.mensalidade_id,NEW.valor_pago,NEW.status,NEW.pagamento_intent_id)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.mensalidade_id,OLD.valor_pago,OLD.status,OLD.pagamento_intent_id) THEN RETURN NEW; END IF;
   -- Existing payments remain reversible, with no movement to another owner.
   IF NEW.status IN ('voided','estornado','rejected') AND
      (NEW.escola_id,NEW.aluno_id,NEW.mensalidade_id,NEW.valor_pago,NEW.pagamento_intent_id)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.mensalidade_id,OLD.valor_pago,OLD.pagamento_intent_id) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.aluno_id,NEW.mensalidade_id,NEW.pagamento_intent_id) IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.mensalidade_id,OLD.pagamento_intent_id) THEN
   IF OLD.aluno_id IS NOT NULL THEN PERFORM internal.assert_archived_student_write(OLD.escola_id,OLD.aluno_id); END IF;
 END IF;
 IF NEW.aluno_id IS NOT NULL THEN PERFORM internal.assert_archived_student_write(NEW.escola_id,NEW.aluno_id); END IF;
 IF NEW.pagamento_intent_id IS NOT NULL THEN
   SELECT * INTO i FROM public.pagamento_intents WHERE id=NEW.pagamento_intent_id AND escola_id=NEW.escola_id FOR SHARE;
   IF NOT FOUND OR (NEW.aluno_id IS NOT NULL AND i.aluno_id IS DISTINCT FROM NEW.aluno_id) THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
   PERFORM internal.assert_archived_student_write(i.escola_id,i.aluno_id);
 END IF;
 IF NEW.mensalidade_id IS NOT NULL THEN
   SELECT * INTO m FROM public.mensalidades WHERE id=NEW.mensalidade_id AND escola_id=NEW.escola_id FOR SHARE;
   IF NOT FOUND OR (NEW.aluno_id IS NOT NULL AND m.aluno_id IS DISTINCT FROM NEW.aluno_id) THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISMATCH' USING ERRCODE='23514'; END IF;
   IF NEW.aluno_id IS NULL THEN PERFORM internal.assert_archived_student_write(m.escola_id,m.aluno_id); END IF;
   IF m.matricula_id IS NOT NULL THEN PERFORM internal.assert_archived_enrollment_write(m.escola_id,m.matricula_id,m.aluno_id); END IF;
 ELSIF NEW.aluno_id IS NULL THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISSING' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_payment_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_payment_write BEFORE INSERT OR UPDATE ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_payment_write();

CREATE FUNCTION internal.guard_archived_intent_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.aluno_id,NEW.amount,NEW.status,NEW.servico_pedido_id)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.amount,OLD.status,OLD.servico_pedido_id) THEN RETURN NEW; END IF;
   IF NEW.status IN ('canceled','failed') AND (NEW.escola_id,NEW.aluno_id,NEW.amount,NEW.servico_pedido_id)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.amount,OLD.servico_pedido_id) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.aluno_id) IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id) THEN
   PERFORM internal.assert_archived_student_write(OLD.escola_id,OLD.aluno_id);
 END IF;
 PERFORM internal.assert_archived_student_write(NEW.escola_id,NEW.aluno_id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_intent_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_intent_write BEFORE INSERT OR UPDATE ON public.pagamento_intents FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_intent_write();

CREATE FUNCTION internal.guard_archived_monthly_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   -- An unchanged amount/competence or a reduction/void without reallocation
   -- is not a new charge. Receipt metadata and reversal remain possible.
   IF (NEW.escola_id,NEW.aluno_id,NEW.matricula_id,NEW.turma_id,NEW.ano_letivo,NEW.ano_referencia,NEW.mes_referencia)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.matricula_id,OLD.turma_id,OLD.ano_letivo,OLD.ano_referencia,OLD.mes_referencia)
      AND coalesce(NEW.valor_previsto,NEW.valor,0)<=coalesce(OLD.valor_previsto,OLD.valor,0)
      AND coalesce(NEW.valor,0)<=coalesce(OLD.valor,0)
      AND coalesce(NEW.valor_pago_total,0)<=coalesce(OLD.valor_pago_total,0)
      AND (NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status IN ('cancelado','isento')
        OR (OLD.status IN ('pago','parcial') AND coalesce(NEW.valor_pago_total,0)<coalesce(OLD.valor_pago_total,0)))
   THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.aluno_id,NEW.matricula_id) IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.matricula_id) THEN
   PERFORM internal.assert_archived_student_write(OLD.escola_id,OLD.aluno_id);
   IF OLD.matricula_id IS NOT NULL THEN PERFORM internal.assert_archived_enrollment_write(OLD.escola_id,OLD.matricula_id,OLD.aluno_id); END IF;
 END IF;
 PERFORM internal.assert_archived_student_write(NEW.escola_id,NEW.aluno_id);
 IF NEW.matricula_id IS NOT NULL THEN PERFORM internal.assert_archived_enrollment_write(NEW.escola_id,NEW.matricula_id,NEW.aluno_id); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_monthly_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_monthly_write BEFORE INSERT OR UPDATE ON public.mensalidades FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_monthly_write();

CREATE FUNCTION internal.guard_archived_enrollment_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.aluno_id,NEW.turma_id,NEW.session_id,NEW.ano_letivo)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.turma_id,OLD.session_id,OLD.ano_letivo)
      AND (NEW.ativo IS NOT TRUE OR OLD.ativo IS TRUE)
      AND (NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('ativo','ativa','active','matriculado'))
   THEN RETURN NEW; END IF;
   IF (NEW.escola_id,NEW.aluno_id) IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id) THEN
     PERFORM internal.assert_archived_student_write(OLD.escola_id,OLD.aluno_id);
   END IF;
 END IF;
 PERFORM internal.assert_archived_student_write(NEW.escola_id,NEW.aluno_id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_enrollment_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_enrollment_write BEFORE INSERT OR UPDATE ON public.matriculas FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_enrollment_write();

CREATE FUNCTION internal.guard_archived_grade_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.matricula_id,NEW.avaliacao_id,NEW.valor,NEW.is_isento)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.matricula_id,OLD.avaliacao_id,OLD.valor,OLD.is_isento) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.matricula_id) IS DISTINCT FROM (OLD.escola_id,OLD.matricula_id) THEN
   PERFORM internal.assert_archived_enrollment_write(OLD.escola_id,OLD.matricula_id);
 END IF;
 PERFORM internal.assert_archived_enrollment_write(NEW.escola_id,NEW.matricula_id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_grade_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_grade_write BEFORE INSERT OR UPDATE ON public.notas FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_grade_write();

CREATE FUNCTION internal.guard_archived_year_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.escola_id,NEW.aluno_id,NEW.matricula_id,NEW.ano_letivo,NEW.ano_letivo_id,NEW.turma_id,NEW.resultado_final,NEW.media_geral,NEW.status_final)
      IS NOT DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.matricula_id,OLD.ano_letivo,OLD.ano_letivo_id,OLD.turma_id,OLD.resultado_final,OLD.media_geral,OLD.status_final) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.escola_id,NEW.aluno_id,NEW.matricula_id) IS DISTINCT FROM (OLD.escola_id,OLD.aluno_id,OLD.matricula_id) THEN
   PERFORM internal.assert_archived_student_write(OLD.escola_id,OLD.aluno_id);
   IF OLD.matricula_id IS NOT NULL THEN PERFORM internal.assert_archived_enrollment_write(OLD.escola_id,OLD.matricula_id,OLD.aluno_id); END IF;
 END IF;
 PERFORM internal.assert_archived_student_write(NEW.escola_id,NEW.aluno_id);
 IF NEW.matricula_id IS NOT NULL THEN PERFORM internal.assert_archived_enrollment_write(NEW.escola_id,NEW.matricula_id,NEW.aluno_id); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_year_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_year_write BEFORE INSERT OR UPDATE ON public.historico_anos FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_year_write();

CREATE FUNCTION internal.guard_archived_discipline_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE h public.historico_anos%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.historico_ano_id,NEW.disciplina_id,NEW.media_final,NEW.resultado,NEW.nota_final,NEW.status_final,NEW.notas_detalhe,NEW.faltas_totais)
      IS NOT DISTINCT FROM (OLD.historico_ano_id,OLD.disciplina_id,OLD.media_final,OLD.resultado,OLD.nota_final,OLD.status_final,OLD.notas_detalhe,OLD.faltas_totais) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND NEW.historico_ano_id IS DISTINCT FROM OLD.historico_ano_id THEN
   SELECT * INTO h FROM public.historico_anos WHERE id=OLD.historico_ano_id FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISSING' USING ERRCODE='23514'; END IF;
   PERFORM internal.assert_archived_student_write(h.escola_id,h.aluno_id);
 END IF;
 SELECT * INTO h FROM public.historico_anos WHERE id=NEW.historico_ano_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_CONTEXT_MISSING' USING ERRCODE='23514'; END IF;
 PERFORM internal.assert_archived_student_write(h.escola_id,h.aluno_id);
 IF h.matricula_id IS NOT NULL THEN PERFORM internal.assert_archived_enrollment_write(h.escola_id,h.matricula_id,h.aluno_id); END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.guard_archived_discipline_write() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_archived_discipline_write BEFORE INSERT OR UPDATE ON public.historico_disciplinas FOR EACH ROW EXECUTE FUNCTION internal.guard_archived_discipline_write();

-- Read-only, live internal exception list. No write/replay or PII beyond IDs.
CREATE FUNCTION public.archived_student_integrity_cases(p_after uuid DEFAULT NULL,p_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path='' AS $$
DECLARE v jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role::text='super_admin') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]'::jsonb) INTO v FROM (
   SELECT a.id,a.escola_id,a.numero_processo,a.deleted_at,
     (SELECT count(*) FROM internal.archived_identity_matches(a.escola_id,a.id,coalesce(nullif(btrim(a.nome),''),a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento)) AS candidates,
     EXISTS(SELECT 1 FROM public.pagamentos p WHERE p.escola_id=a.escola_id AND p.aluno_id=a.id) AS has_payments,
     EXISTS(SELECT 1 FROM public.notas n JOIN public.matriculas m ON m.id=n.matricula_id AND m.escola_id=n.escola_id WHERE m.escola_id=a.escola_id AND m.aluno_id=a.id) AS has_grades
   FROM public.alunos a WHERE a.deleted_at IS NOT NULL AND a.escola_id IS NOT NULL
     AND (p_after IS NULL OR a.id>p_after)
     AND EXISTS(SELECT 1 FROM internal.archived_identity_matches(a.escola_id,a.id,coalesce(nullif(btrim(a.nome),''),a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento))
   ORDER BY a.id LIMIT greatest(1,least(coalesce(p_limit,25),50))
 ) q;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.archived_student_integrity_cases(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.archived_student_integrity_cases(uuid,integer) TO authenticated;
COMMIT;
