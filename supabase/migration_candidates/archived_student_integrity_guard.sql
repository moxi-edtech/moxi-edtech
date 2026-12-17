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
-- Expression indexes execute these pure, immutable normalizers under the writer's role.
-- No table access or privileged business RPC is granted.
GRANT EXECUTE ON FUNCTION internal.archived_student_doc(text),internal.archived_student_name(text) TO authenticated,service_role;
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

-- Identity resolution at the actual admission/import and rollover consumers.
DO $$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.importar_alunos_v4(uuid,uuid,text,date)'::regprocedure) IS DISTINCT FROM 'fd9a899b396fa1e3e4a32bc35dd1ab3c' THEN RAISE EXCEPTION 'IDENTITY_RPC_BASE_DRIFT_importar_alunos_v4'; END IF; END $$;
CREATE OR REPLACE FUNCTION public.importar_alunos_v4(p_import_id uuid, p_escola_id uuid, p_modo text DEFAULT 'migracao'::text, p_data_inicio_financeiro date DEFAULT NULL::date)
 RETURNS TABLE(ok boolean, imported integer, turmas_created integer, matriculas_pendentes integer, errors integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_aluno_id uuid;
  v_turma_id uuid;
  v_turma_status text;
  v_turma_curso_id uuid;
  v_turma_classe_id uuid;
  v_curso_id uuid;
  v_classe_id uuid;
  v_imported int := 0;
  v_matriculas_pendentes int := 0;
  v_erros int := 0;
  v_turmas_created int := 0;
  v_code text;
  v_course_code text;
  v_class_num int;
  v_shift text;
  v_section text;
  v_ano_letivo int;
  v_rowcount int;
  v_curriculo_publicado boolean := false;
  v_matricula_status text := 'pendente';
  v_matricula_ativo boolean := false;
  v_existing_turmas_count int := 0;
  v_existing_classes_count int := 0;
begin
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::text[]),false) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.import_migrations i WHERE i.id=p_import_id AND i.escola_id=p_escola_id FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.staging_alunos sa WHERE sa.import_id=p_import_id AND sa.escola_id IS DISTINCT FROM p_escola_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE='42501'; END IF;
  PERFORM internal.archived_identity_fence(p_escola_id);
  for r in
    select
      sa.*,
      sa.encarregado_nome as nome_encarregado,
      sa.encarregado_telefone as telefone_encarregado,
      sa.encarregado_email as email_encarregado
    from public.staging_alunos sa
    where sa.import_id = p_import_id AND sa.escola_id = p_escola_id
    order by sa.id
  loop
    begin
      v_aluno_id := internal.resolve_student_identity(p_escola_id,
        coalesce(nullif(btrim(r.nome),''),nullif(btrim(r.raw_data->>'NOME_COMPLETO'),'')),
        coalesce(r.data_nascimento::date,(r.raw_data->>'DATA_NASCIMENTO')::date),
        coalesce(nullif(btrim(r.bi_numero),''),nullif(btrim(r.raw_data->>'BI_NUMERO'),'')),NULL,NULL);
      IF EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_escola_id
        AND a.numero_processo_legado=coalesce(nullif(btrim(r.numero_processo),''),nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'),''))
        AND a.id IS DISTINCT FROM v_aluno_id) THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;

      if v_aluno_id is null then
        insert into public.alunos (
          escola_id, nome, nome_completo, data_nascimento,
          bi_numero, nif, sexo, telefone,
          encarregado_nome, encarregado_telefone, encarregado_email,
          numero_processo_legado,
          status, import_id
        ) values (
          p_escola_id,
          coalesce(nullif(btrim(r.nome), ''), nullif(btrim(r.raw_data->>'NOME_COMPLETO'), '')),
          coalesce(nullif(btrim(r.nome), ''), nullif(btrim(r.raw_data->>'NOME_COMPLETO'), '')),
          coalesce(r.data_nascimento::date, (r.raw_data->>'DATA_NASCIMENTO')::date),
          coalesce(nullif(btrim(r.bi_numero), ''), nullif(btrim(r.raw_data->>'BI_NUMERO'), '')),
          coalesce(nullif(btrim(r.nif), ''), nullif(btrim(r.raw_data->>'NIF'), '')),
          coalesce(nullif(upper(btrim(r.sexo)), ''), nullif(upper(btrim(r.raw_data->>'GENERO')), '')),
          coalesce(nullif(btrim(r.telefone), ''), nullif(btrim(r.raw_data->>'TELEFONE'), '')),
          coalesce(nullif(btrim(r.nome_encarregado), ''), nullif(btrim(r.raw_data->>'NOME_ENCARREGADO'), '')),
          coalesce(nullif(btrim(r.telefone_encarregado), ''), nullif(btrim(r.raw_data->>'TELEFONE_ENCARREGADO'), '')),
          lower(coalesce(nullif(btrim(r.email_encarregado), ''), nullif(btrim(r.raw_data->>'EMAIL_ENCARREGADO'), ''))),
          coalesce(nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          'ativo',
          p_import_id
        )
        returning id into v_aluno_id;
      else
        update public.alunos a
        set
          nome = a.nome,
          nome_completo = a.nome_completo,
          data_nascimento = a.data_nascimento,
          bi_numero = a.bi_numero,
          nif = coalesce(nullif(btrim(r.nif), ''), nullif(btrim(r.raw_data->>'NIF'), ''), a.nif),
          sexo = coalesce(nullif(upper(btrim(r.sexo)), ''), nullif(upper(btrim(r.raw_data->>'GENERO')), ''), a.sexo),
          telefone = coalesce(nullif(btrim(r.telefone), ''), nullif(btrim(r.raw_data->>'TELEFONE'), ''), a.telefone),
          encarregado_nome = coalesce(nullif(btrim(r.nome_encarregado), ''), nullif(btrim(r.raw_data->>'NOME_ENCARREGADO'), ''), a.encarregado_nome),
          encarregado_telefone = coalesce(nullif(btrim(r.telefone_encarregado), ''), nullif(btrim(r.raw_data->>'TELEFONE_ENCARREGADO'), ''), a.encarregado_telefone),
          encarregado_email = coalesce(lower(nullif(btrim(r.email_encarregado), '')), lower(nullif(btrim(r.raw_data->>'EMAIL_ENCARREGADO'), '')), a.encarregado_email),
          numero_processo_legado = coalesce(a.numero_processo_legado, nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          updated_at = now(),
          import_id = p_import_id
        where a.id = v_aluno_id;
      end if;

      v_imported := v_imported + 1;

      if p_modo = 'migracao' and (
        nullif(btrim(r.turma_codigo), '') is not null
        or r.classe_numero is not null
        or nullif(btrim(r.turno_codigo), '') is not null
        or nullif(btrim(r.turma_letra), '') is not null
      ) then
        v_turma_id := null;
        v_turma_status := null;
        v_turma_curso_id := null;
        v_turma_classe_id := null;
        v_curso_id := null;
        v_classe_id := null;
        v_existing_turmas_count := 0;
        v_existing_classes_count := 0;
        v_ano_letivo := coalesce(r.ano_letivo, extract(year from now())::int);

        v_code := nullif(upper(regexp_replace(trim(coalesce(r.turma_codigo, '')), '\s+', '', 'g')), '');
        v_course_code := nullif(upper(regexp_replace(coalesce(r.curso_codigo, ''), '[^A-Za-z0-9]', '', 'g')), '');
        v_class_num := r.classe_numero;
        v_shift := case
          when upper(coalesce(r.turno_codigo, '')) in ('M', 'MANHA', 'MANHÃ', 'MATUTINO') then 'M'
          when upper(coalesce(r.turno_codigo, '')) in ('T', 'TARDE', 'VESPERTINO') then 'T'
          when upper(coalesce(r.turno_codigo, '')) in ('N', 'NOITE', 'NOTURNO') then 'N'
          when left(upper(coalesce(r.turno_codigo, '')), 1) in ('M', 'T', 'N') then left(upper(coalesce(r.turno_codigo, '')), 1)
          else null
        end;
        v_section := nullif(upper(regexp_replace(coalesce(r.turma_letra, ''), '[^A-Za-z0-9]', '', 'g')), '');

        if v_code is not null and v_code ~ '^[A-Z0-9]{2,8}-\d{1,2}-(M|T|N)-[A-Z0-9]{1,3}$' then
          v_course_code := coalesce(v_course_code, split_part(v_code, '-', 1));
          v_class_num := coalesce(v_class_num, split_part(v_code, '-', 2)::int);
          v_shift := coalesce(v_shift, split_part(v_code, '-', 3));
          v_section := coalesce(v_section, split_part(v_code, '-', 4));
        elsif v_course_code is not null and v_class_num is not null and v_shift is not null and v_section is not null then
          v_code := format('%s-%s-%s-%s', v_course_code, v_class_num, v_shift, v_section);
        else
          v_code := null;
        end if;

        if v_code is null and v_class_num is not null and v_shift is not null and v_section is not null then
          select
            count(*),
            max(t.id),
            max(t.status_validacao),
            max(t.curso_id),
            max(t.classe_id),
            max(t.turma_codigo)
          into
            v_existing_turmas_count,
            v_turma_id,
            v_turma_status,
            v_turma_curso_id,
            v_turma_classe_id,
            v_code
          from public.turmas t
          where t.escola_id = p_escola_id
            and t.ano_letivo = v_ano_letivo
            and t.classe_num = v_class_num
            and upper(coalesce(t.turno, '')) = v_shift
            and upper(coalesce(t.letra, '')) = v_section;

          if v_existing_turmas_count > 1 then
            raise exception 'Turma ambígua para %ª classe % turno turma % no ano %. Informe CURSO_CODIGO ou TURMA_CODIGO.',
              v_class_num, v_shift, v_section, v_ano_letivo;
          end if;

          if v_existing_turmas_count = 1 then
            v_curso_id := v_turma_curso_id;
            v_classe_id := v_turma_classe_id;
          end if;
        end if;

        if v_code is null and v_course_code is null and v_class_num is not null then
          select
            count(*),
            max(cl.id),
            max(cl.curso_id),
            max(coalesce(nullif(c.course_code, ''), nullif(c.codigo, '')))
          into
            v_existing_classes_count,
            v_classe_id,
            v_curso_id,
            v_course_code
          from public.classes cl
          join public.cursos c on c.id = cl.curso_id
          where cl.escola_id = p_escola_id
            and cl.numero = v_class_num;

          if v_existing_classes_count > 1 then
            raise exception 'Classe % encontrada em múltiplos cursos. Informe CURSO_CODIGO ou TURMA_CODIGO para concluir a importação.', v_class_num;
          end if;

          if v_existing_classes_count = 1 and v_shift is not null and v_section is not null and v_course_code is not null then
            v_course_code := upper(regexp_replace(v_course_code, '[^A-Za-z0-9]', '', 'g'));
            v_code := format('%s-%s-%s-%s', v_course_code, v_class_num, v_shift, v_section);
          end if;
        end if;

        if v_code is null then
          raise exception 'Dados de turma insuficientes para %s. Informe TURMA_CODIGO ou mapeie CURSO_CODIGO + CLASSE_NUMERO + TURNO_CODIGO + TURMA_LETRA.',
            coalesce(r.nome, 'aluno sem nome');
        end if;

        if v_course_code is null then
          v_course_code := split_part(v_code, '-', 1);
        end if;
        if v_class_num is null then
          v_class_num := split_part(v_code, '-', 2)::int;
        end if;
        if v_shift is null then
          v_shift := split_part(v_code, '-', 3);
        end if;
        if v_section is null then
          v_section := split_part(v_code, '-', 4);
        end if;

        if v_curso_id is null then
          select c.id into v_curso_id
          from public.cursos c
          where c.escola_id = p_escola_id
            and upper(regexp_replace(coalesce(nullif(c.course_code, ''), nullif(c.codigo, '')), '[^A-Za-z0-9]', '', 'g')) = v_course_code
          limit 1;
        end if;

        select t.id, t.status_validacao, t.curso_id, t.classe_id
        into v_turma_id, v_turma_status, v_turma_curso_id, v_turma_classe_id
        from public.turmas t
        where t.escola_id = p_escola_id
          and t.ano_letivo = v_ano_letivo
          and t.turma_codigo = v_code
        limit 1;

        if v_turma_id is not null and v_turma_curso_id is not null then
          v_curso_id := v_turma_curso_id;
        end if;

        if v_turma_id is not null and v_turma_classe_id is not null then
          v_classe_id := v_turma_classe_id;
        end if;

        if v_curso_id is null then
          raise exception 'Curso não encontrado para sigla % na turma %.', v_course_code, v_code;
        end if;

        if v_classe_id is null then
          select cl.id into v_classe_id
          from public.classes cl
          where cl.escola_id = p_escola_id
            and cl.curso_id = v_curso_id
            and cl.numero = v_class_num
          limit 1;
        end if;

        if v_classe_id is null then
          raise exception 'Classe % não encontrada para o curso % na turma %.', v_class_num, v_course_code, v_code;
        end if;

        v_curriculo_publicado := false;
        if v_curso_id is not null then
          select exists (
            select 1
            from public.curso_curriculos cc
            join public.anos_letivos al on al.id = cc.ano_letivo_id
            where cc.escola_id = p_escola_id
              and cc.curso_id = v_curso_id
              and al.ano = v_ano_letivo
              and cc.status = 'published'
          ) into v_curriculo_publicado;
        end if;

        if v_turma_id is null then
          insert into public.turmas (
            escola_id, ano_letivo, turma_code, curso_id, classe_id, classe_num, turno, letra,
            turma_codigo, nome, status_validacao, import_id
          )
          values (
            p_escola_id, v_ano_letivo, v_code, v_curso_id, v_classe_id, v_class_num, v_shift, v_section,
            v_code, v_code || ' (Auto)',
            case when v_curriculo_publicado then 'ativo' else 'rascunho' end,
            p_import_id
          )
          on conflict (escola_id, ano_letivo, turma_codigo)
          do update set
            curso_id = excluded.curso_id,
            classe_id = coalesce(public.turmas.classe_id, excluded.classe_id),
            classe_num = excluded.classe_num,
            turno = excluded.turno,
            letra = excluded.letra
          returning id, status_validacao into v_turma_id, v_turma_status;

          v_turmas_created := v_turmas_created + 1;
        end if;

        if v_turma_id is not null then
          v_matricula_status := 'pendente';
          v_matricula_ativo := false;
          if v_turma_status = 'ativo' and v_curriculo_publicado then
            v_matricula_status := 'ativo';
            v_matricula_ativo := true;
          end if;

          insert into public.matriculas (
            escola_id, aluno_id, turma_id, ano_letivo,
            session_id,
            status, ativo, data_matricula,
            numero_matricula,
            data_inicio_financeiro,
            import_id
          ) values (
            p_escola_id, v_aluno_id, v_turma_id, v_ano_letivo,
            (select al.id from public.anos_letivos al where al.escola_id = p_escola_id and al.ano = v_ano_letivo limit 1),
            v_matricula_status, v_matricula_ativo, current_date,
            null,
            p_data_inicio_financeiro,
            p_import_id
          )
          on conflict (escola_id, aluno_id, ano_letivo) do nothing;

          get diagnostics v_rowcount = row_count;
          if v_rowcount > 0 and v_matricula_status = 'pendente' then
            v_matriculas_pendentes := v_matriculas_pendentes + 1;
          end if;
        end if;
      end if;

    exception when others then
      IF SQLERRM IN ('STUDENT_IDENTITY_CONFLICT','ARCHIVED_STUDENT_IDENTITY_CONFLICT') THEN RAISE; END IF;
      v_erros := v_erros + 1;
      insert into public.import_errors(import_id, message, raw_value)
      values (p_import_id, sqlerrm, coalesce(r.nome, ''));
    end;
  end loop;

  return query select true, v_imported, v_turmas_created, v_matriculas_pendentes, v_erros;
end;
$function$;
DO $$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.admissao_convert_to_matricula(uuid,uuid,jsonb)'::regprocedure) IS DISTINCT FROM 'bafc8b3d3d4ffce3b0efcbec9a33bb20' THEN RAISE EXCEPTION 'IDENTITY_RPC_BASE_DRIFT_admissao_convert_to_matricula'; END IF; END $$;
CREATE OR REPLACE FUNCTION public.admissao_convert_to_matricula(p_escola_id uuid, p_candidatura_id uuid, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid := public.current_tenant_escola_id();
  v_cand record;
  v_from text;
  v_to text := 'matriculado';
  v_matricula_id uuid;
  v_existing_matricula_id uuid;
  v_existing_candidatura_id uuid;
  v_existing_numero_matricula bigint;
  v_existing_matricula_status text;
  v_turma_id uuid;
  v_turma_raw text;
  v_aluno_id uuid;
  v_numero_matricula bigint;
  v_dados jsonb := '{}'::jsonb;
  v_nome text;
  v_email text;
  v_telefone text;
  v_bi text;
  v_tipo_documento text;
  v_numero_documento text;
  v_data_nascimento date;
  v_sexo text;
  v_responsavel_nome text;
  v_responsavel_contato text;
  v_naturalidade text;
  v_provincia text;
  v_pai_nome text;
  v_mae_nome text;
  v_nif text;
  v_endereco text;
  v_encarregado_email text;
  v_encarregado_relacao text;
  v_responsavel_financeiro_nome text;
  v_responsavel_financeiro_nif text;
  v_mesmo_que_encarregado boolean;
  v_documentos jsonb;
  v_campos_extras jsonb;
  v_profile_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_escola_id IS NULL OR p_escola_id IS DISTINCT FROM v_tenant THEN
    RAISE EXCEPTION 'Acesso negado: escola inválida.';
  END IF;

  IF NOT coalesce(public.user_has_role_in_school(p_escola_id, array['secretaria','admin','admin_escola','staff_admin','financeiro','diretor','secretaria_financeiro','admin_financeiro']),false) THEN
    RAISE EXCEPTION 'Acesso negado: permissões insuficientes.';
  END IF;

  SELECT status, matricula_id, escola_id, aluno_id, ano_letivo, nome_candidato, dados_candidato, turma_preferencial_id
  INTO v_cand
  FROM public.candidaturas
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant
  FOR UPDATE;

  IF v_cand.status IS NULL THEN
    RAISE EXCEPTION 'Candidatura não encontrada.';
  END IF;

  v_from := v_cand.status;

  IF v_from = 'matriculado' THEN
    RETURN v_cand.matricula_id;
  END IF;

  IF v_from NOT IN ('aprovada', 'aguardando_pagamento', 'aguardando_compensacao') THEN
    RAISE EXCEPTION 'Transição inválida: % -> matriculado (requer aprovada)', v_from;
  END IF;

  IF v_from IN ('aguardando_pagamento', 'aguardando_compensacao')
    AND NOT public.user_has_role_in_school(
      p_escola_id,
      array['financeiro','admin','admin_escola','staff_admin']
    ) THEN
    RAISE EXCEPTION 'Aguardando validação financeira.';
  END IF;

  v_turma_raw := nullif(p_metadata->>'turma_id', '');
  IF v_turma_raw IS NULL THEN
    v_turma_raw := nullif(v_cand.turma_preferencial_id::text, '');
  END IF;
  IF v_turma_raw IS NULL THEN
    v_turma_raw := nullif(v_cand.dados_candidato->>'turma_preferencial_id', '');
  END IF;

  BEGIN
    v_turma_id := v_turma_raw::uuid;
  EXCEPTION WHEN others THEN
    v_turma_id := NULL;
  END;

  IF v_turma_id IS NULL THEN
    RAISE EXCEPTION 'Turma inválida.';
  END IF;

  v_dados := coalesce(v_cand.dados_candidato, '{}'::jsonb);
  v_nome := coalesce(nullif(v_cand.nome_candidato, ''), nullif(v_dados->>'nome_completo', ''), nullif(v_dados->>'nome', ''), nullif(v_dados->>'nome_candidato', ''));
  v_email := nullif(v_dados->>'email', '');
  v_telefone := nullif(v_dados->>'telefone', '');
  v_bi := coalesce(nullif(v_dados->>'bi_numero', ''), nullif(v_dados->>'numero_documento', ''));
  v_tipo_documento := nullif(v_dados->>'tipo_documento', '');
  v_numero_documento := coalesce(nullif(v_dados->>'numero_documento', ''), nullif(v_dados->>'bi_numero', ''));
  v_data_nascimento := nullif(v_dados->>'data_nascimento', '')::date;
  v_sexo := nullif(v_dados->>'sexo', '');
  v_responsavel_nome := nullif(v_dados->>'responsavel_nome', '');
  v_responsavel_contato := nullif(v_dados->>'responsavel_contato', '');
  v_naturalidade := nullif(v_dados->>'naturalidade', '');
  v_provincia := nullif(v_dados->>'provincia', '');
  v_pai_nome := nullif(v_dados->>'pai_nome', '');
  v_mae_nome := nullif(v_dados->>'mae_nome', '');
  v_nif := nullif(v_dados->>'nif', '');
  v_endereco := nullif(v_dados->>'endereco', '');
  v_encarregado_email := nullif(v_dados->>'encarregado_email', '');
  v_encarregado_relacao := nullif(v_dados->>'encarregado_relacao', '');
  v_responsavel_financeiro_nome := nullif(v_dados->>'responsavel_financeiro_nome', '');
  v_responsavel_financeiro_nif := nullif(v_dados->>'responsavel_financeiro_nif', '');
  v_mesmo_que_encarregado :=
    CASE
      WHEN v_dados ? 'mesmo_que_encarregado' THEN (v_dados->>'mesmo_que_encarregado')::boolean
      ELSE NULL
    END;
  v_documentos :=
    CASE
      WHEN jsonb_typeof(v_dados->'documentos') = 'object' THEN v_dados->'documentos'
      ELSE NULL
    END;
  v_campos_extras :=
    CASE
      WHEN jsonb_typeof(v_dados->'campos_extras') = 'object' THEN v_dados->'campos_extras'
      ELSE NULL
    END;

  v_aluno_id := internal.resolve_student_identity(p_escola_id,v_nome,v_data_nascimento,v_bi,v_numero_documento,v_cand.aluno_id);

  IF v_aluno_id IS NULL THEN
    BEGIN
      INSERT INTO public.alunos (
        escola_id,
        nome,
        bi_numero,
        tipo_documento,
        numero_documento,
        telefone,
        email,
        data_nascimento,
        sexo,
        naturalidade,
        provincia,
        pai_nome,
        mae_nome,
        nif,
        endereco,
        responsavel_nome,
        responsavel_contato,
        telefone_responsavel,
        encarregado_nome,
        encarregado_telefone,
        encarregado_email,
        encarregado_relacao,
        responsavel_financeiro_nome,
        responsavel_financeiro_nif,
        mesmo_que_encarregado,
        documentos,
        campos_extras,
        status,
        created_at
      ) VALUES (
        v_cand.escola_id,
        v_nome,
        v_bi,
        v_tipo_documento,
        v_numero_documento,
        v_telefone,
        v_email,
        v_data_nascimento,
        v_sexo,
        v_naturalidade,
        v_provincia,
        v_pai_nome,
        v_mae_nome,
        v_nif,
        v_endereco,
        v_responsavel_nome,
        v_responsavel_contato,
        v_responsavel_contato,
        v_responsavel_nome,
        v_responsavel_contato,
        v_encarregado_email,
        v_encarregado_relacao,
        v_responsavel_financeiro_nome,
        v_responsavel_financeiro_nif,
        v_mesmo_que_encarregado,
        coalesce(v_documentos, '{}'::jsonb),
        coalesce(v_campos_extras, '{}'::jsonb),
        'ativo',
        now()
      )
      RETURNING id INTO v_aluno_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001';
    END;
  END IF;

  SELECT m.id, m.numero_matricula, m.status
  INTO v_existing_matricula_id, v_existing_numero_matricula, v_existing_matricula_status
  FROM public.matriculas m
  WHERE m.aluno_id = v_aluno_id
    AND m.ano_letivo = v_cand.ano_letivo
    AND m.escola_id = p_escola_id
  ORDER BY (m.status IN ('ativo','pendente')) DESC, m.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing_matricula_id IS NOT NULL THEN
    SELECT c.id
    INTO v_existing_candidatura_id
    FROM public.candidaturas c
    WHERE c.escola_id = p_escola_id
      AND c.matricula_id = v_existing_matricula_id
      AND c.id <> p_candidatura_id
    ORDER BY c.created_at DESC NULLS LAST
    LIMIT 1;

    IF v_existing_candidatura_id IS NOT NULL
      AND (
        lower(coalesce(v_existing_matricula_status, '')) IN ('ativo', 'ativa', 'active')
        OR v_existing_numero_matricula IS NOT NULL
      ) THEN
      RAISE EXCEPTION 'Aluno/documento já possui matrícula finalizada neste ano letivo.'
        USING
          ERRCODE = 'unique_violation',
          CONSTRAINT = 'candidaturas_matricula_id_unique',
          DETAIL = format(
            'Matrícula %s já está vinculada à candidatura %s (número %s).',
            v_existing_matricula_id,
            v_existing_candidatura_id,
            coalesce(v_existing_numero_matricula::text, 'sem número')
          ),
          HINT = 'Abra a matrícula existente ou cancele/arquive a candidatura duplicada.';
    ELSIF v_existing_candidatura_id IS NOT NULL THEN
      RAISE EXCEPTION 'Aluno/documento já possui rascunho de matrícula neste ano letivo.'
        USING
          ERRCODE = 'unique_violation',
          CONSTRAINT = 'candidaturas_matricula_draft_conflict',
          DETAIL = format(
            'Matrícula %s (%s) já está vinculada à candidatura %s.',
            v_existing_matricula_id,
            coalesce(v_existing_matricula_status, 'sem status'),
            v_existing_candidatura_id
          ),
          HINT = 'Retome a candidatura existente para finalizar a matrícula ou arquive a candidatura duplicada.';
    END IF;
  END IF;

  UPDATE public.candidaturas
  SET aluno_id = v_aluno_id
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant
    AND aluno_id IS DISTINCT FROM v_aluno_id;

  v_numero_matricula := public.confirmar_matricula_core(
    v_aluno_id,
    v_cand.ano_letivo,
    v_turma_id,
    NULL
  );

  IF v_numero_matricula IS NULL THEN
    RAISE EXCEPTION 'Falha ao gerar matrícula.';
  END IF;

  SELECT m.id
  INTO v_matricula_id
  FROM public.matriculas m
  WHERE m.aluno_id = v_aluno_id
    AND m.ano_letivo = v_cand.ano_letivo
    AND m.escola_id = p_escola_id
  ORDER BY (m.status IN ('ativo','pendente')) DESC, m.created_at DESC
  LIMIT 1;

  IF v_matricula_id IS NULL THEN
    RAISE EXCEPTION 'Falha ao localizar matrícula.';
  END IF;

  UPDATE public.alunos
  SET
    nome = coalesce(nome, v_nome),
    email = coalesce(email, v_email),
    telefone = coalesce(telefone, v_telefone),
    tipo_documento = coalesce(tipo_documento, v_tipo_documento),
    data_nascimento = coalesce(data_nascimento, v_data_nascimento),
    sexo = coalesce(sexo, v_sexo),
    naturalidade = coalesce(naturalidade, v_naturalidade),
    provincia = coalesce(provincia, v_provincia),
    pai_nome = coalesce(pai_nome, v_pai_nome),
    mae_nome = coalesce(mae_nome, v_mae_nome),
    nif = coalesce(nif, v_nif),
    endereco = coalesce(endereco, v_endereco),
    responsavel = coalesce(responsavel, v_responsavel_nome),
    responsavel_nome = coalesce(responsavel_nome, v_responsavel_nome),
    responsavel_contato = coalesce(responsavel_contato, v_responsavel_contato),
    telefone_responsavel = coalesce(telefone_responsavel, v_responsavel_contato),
    encarregado_nome = coalesce(encarregado_nome, v_responsavel_nome),
    encarregado_telefone = coalesce(encarregado_telefone, v_responsavel_contato),
    encarregado_email = coalesce(encarregado_email, v_encarregado_email),
    encarregado_relacao = coalesce(encarregado_relacao, v_encarregado_relacao),
    responsavel_financeiro_nome = coalesce(responsavel_financeiro_nome, v_responsavel_financeiro_nome),
    responsavel_financeiro_nif = coalesce(responsavel_financeiro_nif, v_responsavel_financeiro_nif),
    mesmo_que_encarregado = coalesce(mesmo_que_encarregado, v_mesmo_que_encarregado),
    documentos =
      CASE
        WHEN documentos IS NULL OR documentos = '{}'::jsonb THEN coalesce(v_documentos, documentos, '{}'::jsonb)
        ELSE documentos
      END,
    campos_extras =
      CASE
        WHEN campos_extras IS NULL OR campos_extras = '{}'::jsonb THEN coalesce(v_campos_extras, campos_extras, '{}'::jsonb)
        ELSE campos_extras
      END
  WHERE id = v_aluno_id
    AND escola_id = v_tenant;

  SELECT profile_id
  INTO v_profile_id
  FROM public.alunos
  WHERE id = v_aluno_id
    AND escola_id = v_tenant;

  -- Profile/login ownership is maintained by the dedicated Auth flow.

  PERFORM set_config('app.rpc_internal', 'on', true);

  UPDATE public.candidaturas
  SET
    status = v_to,
    matricula_id = v_matricula_id,
    matriculado_em = now(),
    updated_at = now()
  WHERE id = p_candidatura_id
    AND escola_id = v_tenant;

  INSERT INTO public.candidaturas_status_log (
    escola_id,
    candidatura_id,
    from_status,
    to_status,
    metadata
  ) VALUES (
    p_escola_id,
    p_candidatura_id,
    v_from,
    v_to,
    jsonb_build_object(
      'matricula_id', v_matricula_id,
      'numero_matricula', v_numero_matricula,
      'aluno_id', v_aluno_id
    ) || coalesce(p_metadata, '{}'::jsonb)
  );

  PERFORM financeiro.gerar_carnet_anual(v_matricula_id);

  RETURN v_matricula_id;
END;
$function$;
DO $$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_pos_virada_pendencias(uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM 'dd6f0087ec30dcfa625b8ce6cc3fca1b' THEN RAISE EXCEPTION 'IDENTITY_RPC_BASE_DRIFT_get_pos_virada_pendencias'; END IF; END $$;
CREATE OR REPLACE FUNCTION public.get_pos_virada_pendencias(p_escola_id uuid, p_origem_session_id uuid, p_destino_session_id uuid)
 RETURNS TABLE(matricula_id uuid, reclassificacao_id uuid, aluno_id uuid, nome text, turma text, status_matricula text, saldo numeric, motivo text, tipo text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
    RAISE EXCEPTION 'AUTH: escola_id inválido';
  END IF;
  IF NOT public.user_has_role_in_school(
    p_escola_id,
    ARRAY['admin','admin_escola','staff_admin','admin_secretaria','admin_financeiro','diretor','secretaria_financeiro','secretaria']
  ) THEN
    RAISE EXCEPTION 'AUTH: permissão negada';
  END IF;

  RETURN QUERY
  WITH matricula_saldos AS (
    SELECT m.id AS matricula_id,
           COALESCE(SUM(
             CASE
               WHEN me.status IN ('pago', 'isento', 'cancelado') THEN 0
               ELSE GREATEST(
                 COALESCE(me.valor_previsto, me.valor, 0) - COALESCE(me.valor_pago_total, 0),
                 0
               )
             END
           ), 0)::numeric AS saldo
    FROM public.matriculas m
    LEFT JOIN public.mensalidades me
      ON me.escola_id = p_escola_id
     AND me.matricula_id = m.id
    WHERE m.escola_id = p_escola_id
      AND m.session_id IN (p_origem_session_id, p_destino_session_id)
    GROUP BY m.id
  ), source_rows AS (
    SELECT m.id AS matricula_id,
           NULL::uuid AS reclassificacao_id,
           m.aluno_id,
           COALESCE(NULLIF(a.nome_completo, ''), NULLIF(a.nome, ''), 'Aluno sem nome') AS nome,
           COALESCE(t.nome, 'Turma anterior') AS turma,
           m.status::text AS status_matricula,
           COALESCE(ms.saldo, 0)::numeric AS saldo,
           CASE WHEN COALESCE(ms.saldo, 0) > 0 THEN 'divida' ELSE 'revisao' END AS motivo,
           NULL::text AS tipo
    FROM public.matriculas m
    JOIN public.alunos a ON a.id = m.aluno_id AND a.escola_id = p_escola_id
    LEFT JOIN public.turmas t ON t.id = m.turma_id AND t.escola_id = p_escola_id
    LEFT JOIN matricula_saldos ms ON ms.matricula_id = m.id
    WHERE m.escola_id = p_escola_id
      AND (a.deleted_at IS NULL OR NOT EXISTS(SELECT 1 FROM internal.archived_identity_matches(a.escola_id,a.id,coalesce(nullif(btrim(a.nome),''),a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento)))
      AND m.session_id = p_origem_session_id
      AND m.ativo = false
      AND NOT EXISTS (
        SELECT 1 FROM public.matriculas target
        WHERE target.escola_id = p_escola_id
          AND target.aluno_id = m.aluno_id
          AND target.session_id = p_destino_session_id
          AND target.ativo = true
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.matricula_reclassificacoes mr
        WHERE mr.escola_id = p_escola_id
          AND mr.aluno_id = m.aluno_id
          AND mr.destino_session_id = p_destino_session_id
          AND mr.status = 'aguardando_destino'
      )
  ), finalist_rows AS (
    SELECT mr.matricula_id,
           mr.id AS reclassificacao_id,
           mr.aluno_id,
           COALESCE(NULLIF(a.nome_completo, ''), NULLIF(a.nome, ''), 'Aluno sem nome') AS nome,
           COALESCE(origin_turma.nome, target_turma.nome, 'Turma não definida') AS turma,
           m.status::text AS status_matricula,
           COALESCE(ms.saldo, 0)::numeric AS saldo,
           'finalista'::text AS motivo,
           mr.tipo::text AS tipo
    FROM public.matricula_reclassificacoes mr
    JOIN public.alunos a ON a.id = mr.aluno_id AND a.escola_id = p_escola_id
    LEFT JOIN public.matriculas m ON m.id = mr.matricula_id AND m.escola_id = p_escola_id
    LEFT JOIN public.turmas origin_turma ON origin_turma.id = mr.origem_turma_id AND origin_turma.escola_id = p_escola_id
    LEFT JOIN public.turmas target_turma ON target_turma.id = mr.destino_turma_id AND target_turma.escola_id = p_escola_id
    LEFT JOIN matricula_saldos ms ON ms.matricula_id = mr.matricula_id
    WHERE mr.escola_id = p_escola_id
      AND (a.deleted_at IS NULL OR NOT EXISTS(SELECT 1 FROM internal.archived_identity_matches(a.escola_id,a.id,coalesce(nullif(btrim(a.nome),''),a.nome_completo),a.data_nascimento,a.bi_numero,a.numero_documento)))
      AND mr.destino_session_id = p_destino_session_id
      AND mr.status = 'aguardando_destino'
  )
  SELECT * FROM source_rows
  UNION ALL
  SELECT * FROM finalist_rows
  ORDER BY nome;
END;
$function$;

COMMIT;
