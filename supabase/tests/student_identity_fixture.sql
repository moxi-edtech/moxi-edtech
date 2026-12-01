-- Disposable PostgreSQL only. Never run against an operational database.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA internal;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE TABLE public.profiles(user_id uuid,role text,deleted_at timestamptz);
INSERT INTO public.profiles VALUES('20000000-0000-0000-0000-000000000002','super_admin',NULL);
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE TABLE public.import_migrations(id uuid PRIMARY KEY,escola_id uuid NOT NULL);
CREATE FUNCTION public.user_has_role_in_school(p_escola_id uuid,p_roles text[]) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM public.escola_users e WHERE e.escola_id=p_escola_id AND e.user_id=auth.uid() AND e.papel=ANY(p_roles))
$$;
CREATE TABLE public.alunos(
  id uuid PRIMARY KEY, escola_id uuid NOT NULL, nome text, nome_completo text, data_nascimento date,
  bi_numero text,numero_documento text,numero_processo text,numero_processo_legado text,
  deleted_at timestamptz,deleted_by uuid,deletion_reason text,status text DEFAULT 'ativo',
  profile_id uuid,usuario_auth_id uuid,acesso_liberado boolean DEFAULT false,telefone text
);
CREATE UNIQUE INDEX alunos_bi_key ON public.alunos(escola_id,bi_numero) WHERE bi_numero IS NOT NULL;
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid REFERENCES public.alunos(id));
CREATE TABLE public.notas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,matricula_id uuid REFERENCES public.matriculas(id),avaliacao_id uuid NOT NULL,valor numeric,is_isento boolean DEFAULT false);
CREATE TABLE public.pagamentos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid);
CREATE TABLE public.documentos_emitidos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,aluno_id uuid REFERENCES public.alunos(id));
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.alunos,public.pagamentos TO authenticated;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY test_school ON public.alunos TO authenticated USING(escola_id='10000000-0000-0000-0000-000000000001') WITH CHECK(escola_id='10000000-0000-0000-0000-000000000001');
GRANT SELECT ON public.escola_users TO authenticated;
INSERT INTO public.escola_users VALUES('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','secretaria');
-- Existing duplicate is retained during migration; one pair has history.
INSERT INTO public.alunos(id,escola_id,nome,data_nascimento,bi_numero,numero_documento,numero_processo) VALUES
('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Ana Teste','2012-01-01','AB-123','AB-123','001'),
('30000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','Ana Teste','2012-01-01','AB123','AB123','002'),
('30000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','Bela Teste','2011-01-01','CD-456','CD-456','003'),
('30000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','Bela Teste','2011-01-01','CD456','CD456','004'),
('30000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000002','Ana Teste','2012-01-01','AB123','AB123','001');
INSERT INTO public.matriculas VALUES('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003');
INSERT INTO public.matriculas VALUES('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000004');
INSERT INTO public.notas VALUES
('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','80000000-0000-0000-0000-000000000001',12,false),
('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','80000000-0000-0000-0000-000000000001',15,false);

-- Production #525 identity core (no application data); installed after the legacy fixture rows.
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


