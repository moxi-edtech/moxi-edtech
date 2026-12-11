-- Forward-only candidate, after the 14 installed candidates and two pending RLS reconciliations.
-- Preserve the original curricular writer boundary. Explicit, private, transaction-local
-- authorizations are opened/closed by the four existing canonical writers, not callers.
-- No authenticated grants; no caller GUC; no role reassignment; no historical replay.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $preflight$
DECLARE r record; o oid; expected_config text[];
BEGIN
 IF current_user <> 'postgres' OR to_regclass('internal.pedagogical_curricular_execution_context') IS NOT NULL
 OR pg_has_role('authenticated','postgres','MEMBER') OR pg_has_role('anon','postgres','MEMBER')
 OR pg_has_role('service_role','postgres','MEMBER') OR pg_has_role('klasse_curriculum_writer','postgres','MEMBER')
 OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('authenticated','anon','service_role','klasse_curriculum_writer') AND has_schema_privilege(rolname,'internal','CREATE'))
 OR (SELECT column_default FROM information_schema.columns WHERE table_schema='public' AND table_name='turmas' AND column_name='id') IS DISTINCT FROM 'gen_random_uuid()'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_CONTEXT_BASELINE_CHANGED'; END IF;
 FOR r IN SELECT * FROM (VALUES
  ('internal.guard_curriculum_director_execution_v1()','ec0c55a2e1587889edf644bb5350a86e',false,'search_path=""'),
  ('public.tg_fill_turma_disciplinas()','77801b09943bf8bc0601a4923af550e4',false,'search_path=pg_catalog, public'),
  ('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)','f4a3b4ef39bc509fbc047f294f701741',true,'search_path=public'),
  ('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)','71a43afe5e9a1ebb25015fb21a94bc78',true,'search_path=""'),
  ('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)','4931becafbc347b65a11fc4f31bff020',true,'search_path=""'),
  ('public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[])','773a5c2de71a58aa7c74971a50f42caf',true,'search_path=""'),
  ('klasse_private.pedagogical_assignment_allowed(uuid,uuid,uuid)','5a185cecc235cc1d862ff73297586e15',false,'search_path=""')
 ) x(signature,body_hash,definer,path) LOOP
  o:=to_regprocedure(r.signature);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=o AND pg_get_userbyid(p.proowner)='postgres'
   AND md5(btrim(p.prosrc))=r.body_hash AND p.prosecdef=r.definer AND p.proconfig=ARRAY[r.path])
  THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_WRITER_DRIFT: %',r.signature; END IF;
 END LOOP;
 IF (SELECT count(*) FROM pg_trigger WHERE tgname='trg_00_curriculum_director_execution_v1'
  AND tgrelid IN ('public.curso_curriculos'::regclass,'public.curso_matriz'::regclass,'public.turma_disciplinas'::regclass)
  AND tgfoid=to_regprocedure('internal.guard_curriculum_director_execution_v1()')
  AND tgtype=31 AND tgqual IS NULL AND tgenabled IN ('O','A') AND NOT tgisinternal)<>3
 OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.turmas'::regclass
  AND tgname='fill_turma_disciplinas_on_turma_insert' AND tgfoid=to_regprocedure('public.tg_fill_turma_disciplinas()')
  AND tgtype=5 AND tgqual IS NULL AND tgenabled IN ('O','A') AND NOT tgisinternal)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_TRIGGER_DRIFT'; END IF;
END $preflight$;

CREATE TABLE internal.pedagogical_curricular_execution_context (
 transaction_id bigint PRIMARY KEY,
 actor_id uuid NOT NULL,
 escola_id uuid NOT NULL,
 turma_id uuid NOT NULL,
 year_id uuid NOT NULL,
 capability text NOT NULL CHECK(capability IN ('classes.create','teachers.assign','teachers.replace','teachers.remove')),
 matrix_id uuid,
 old_professor uuid,
 new_professor uuid,
 polo_id uuid,
 CHECK (
  (capability='classes.create' AND matrix_id IS NULL AND old_professor IS NULL AND new_professor IS NULL)
  OR (capability='teachers.assign' AND matrix_id IS NOT NULL AND new_professor IS NOT NULL AND (old_professor IS NULL OR old_professor=new_professor) AND polo_id IS NULL)
  OR (capability='teachers.replace' AND matrix_id IS NOT NULL AND old_professor IS NOT NULL AND new_professor IS NOT NULL AND old_professor<>new_professor AND polo_id IS NULL)
  OR (capability='teachers.remove' AND matrix_id IS NOT NULL AND old_professor IS NOT NULL AND new_professor IS NULL AND polo_id IS NULL)
 )
);
ALTER TABLE internal.pedagogical_curricular_execution_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.pedagogical_curricular_execution_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;
DO $acl$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','klasse_curriculum_writer')
  AND (has_table_privilege(rolname,'internal.pedagogical_curricular_execution_context','SELECT')
   OR has_table_privilege(rolname,'internal.pedagogical_curricular_execution_context','INSERT')
   OR has_table_privilege(rolname,'internal.pedagogical_curricular_execution_context','UPDATE')
   OR has_table_privilege(rolname,'internal.pedagogical_curricular_execution_context','DELETE')))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_CONTEXT_ACL'; END IF;
END $acl$;

-- Only the four existing postgres-owned writers are modified, with exact
-- predecessor hashes and single-match anchors. Preserve signatures, ACLs,
-- SECURITY DEFINER, search_path, existing validation, locks and audit writes.
DO $patch$
DECLARE r record; d text; n integer;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)',
  $old$        INSERT INTO public.turmas (
          escola_id,$old$,
  $new$        v_turma_id:=pg_catalog.gen_random_uuid();
        IF v_dp THEN
          INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,polo_id)
          VALUES(pg_catalog.txid_current(),v_actor_id,p_escola_id,v_turma_id,v_ano_letivo_id,'classes.create',v_polo);
        END IF;
        INSERT INTO public.turmas (
          id,
          escola_id,$new$),
 ('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)',
  $old$        VALUES (
          p_escola_id,
          p_curso_id,$old$,
  $new$        VALUES (
          v_turma_id,
          p_escola_id,
          p_curso_id,$new$),
 ('public.gerar_turmas_from_curriculo(uuid,uuid,integer,jsonb,text)',
  $old$        RETURNING id INTO v_turma_id;

        IF v_turma_id IS NOT NULL THEN$old$,
  $new$        RETURNING id INTO v_turma_id;
        IF v_dp THEN
          DELETE FROM internal.pedagogical_curricular_execution_context
          WHERE transaction_id=pg_catalog.txid_current() AND actor_id=v_actor_id AND capability='classes.create';
        END IF;

        IF v_turma_id IS NOT NULL THEN$new$),
 ('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)',
  $old$  UPDATE public.turma_disciplinas
  SET professor_id = p_professor_id$old$,
  $new$  IF v_dp THEN
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor,new_professor)
    VALUES(pg_catalog.txid_current(),auth.uid(),p_escola_id,p_turma_id,v_ano_id,'teachers.assign',p_curso_matriz_id,v_owner,p_professor_id);
  END IF;
  UPDATE public.turma_disciplinas
  SET professor_id = p_professor_id$new$),
 ('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)',
  $old$  IF v_dp THEN
    -- Audit in the same transaction as both canonical links.$old$,
  $new$  IF v_dp THEN
    DELETE FROM internal.pedagogical_curricular_execution_context
    WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.assign';
    -- Audit in the same transaction as both canonical links.$new$),
 ('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)',
  $old$  UPDATE public.turma_disciplinas td SET professor_id=p_professor_novo_id$old$,
  $new$  IF v_dp THEN
    INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor,new_professor)
    VALUES(pg_catalog.txid_current(),v_actor,p_escola_id,p_turma_id,v_ano_id,'teachers.replace',p_curso_matriz_id,p_professor_anterior_id,p_professor_novo_id);
  END IF;
  UPDATE public.turma_disciplinas td SET professor_id=p_professor_novo_id$new$),
 ('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)',
  $old$  UPDATE public.turma_disciplinas_professores tdp
  SET professor_id=p_professor_novo_id,$old$,
  $new$  IF v_dp THEN
    DELETE FROM internal.pedagogical_curricular_execution_context
    WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.replace';
  END IF;
  UPDATE public.turma_disciplinas_professores tdp
  SET professor_id=p_professor_novo_id,$new$),
 ('public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[])',
  $old$    UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=v_td.id$old$,
  $new$    IF v_dp THEN
      INSERT INTO internal.pedagogical_curricular_execution_context(transaction_id,actor_id,escola_id,turma_id,year_id,capability,matrix_id,old_professor)
      VALUES(pg_catalog.txid_current(),auth.uid(),p_escola_id,p_turma_id,v_t.ano_letivo_id,'teachers.remove',v_matrix,p_professor_anterior_id);
    END IF;
    UPDATE public.turma_disciplinas SET professor_id=NULL WHERE id=v_td.id$new$),
 ('public.remove_teacher_assignment_atomic(uuid,uuid,uuid,uuid,text,uuid[])',
  $old$    DELETE FROM public.turma_disciplinas_professores WHERE id=v_tdp.id$old$,
  $new$    IF v_dp THEN
      DELETE FROM internal.pedagogical_curricular_execution_context
      WHERE transaction_id=pg_catalog.txid_current() AND capability='teachers.remove';
    END IF;
    DELETE FROM public.turma_disciplinas_professores WHERE id=v_tdp.id$new$)
 ) x(signature,old_anchor,new_anchor) LOOP
  SELECT pg_get_functiondef(to_regprocedure(r.signature)) INTO STRICT d;
  IF d IS NULL THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_WRITER_MISSING: %',r.signature; END IF;
  n:=(length(d)-length(replace(d,r.old_anchor,'')))/length(r.old_anchor);
  IF n<>1 THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_ANCHOR_DRIFT: % (% matches)',r.signature,n; END IF;
  EXECUTE replace(d,r.old_anchor,r.new_anchor);
 END LOOP;
END $patch$;

CREATE OR REPLACE FUNCTION internal.guard_curriculum_director_execution_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $guard$
DECLARE ctx internal.pedagogical_curricular_execution_context%ROWTYPE; a jsonb;
BEGIN
 -- No exception for clients, legacy directors, other curricular relations,
 -- deletes, or operations outside a private canonical writer context.
 IF current_user='postgres' AND TG_RELID='public.turma_disciplinas'::regclass AND TG_OP IN ('INSERT','UPDATE') THEN
  SELECT * INTO ctx FROM internal.pedagogical_curricular_execution_context WHERE transaction_id=pg_catalog.txid_current();
  IF FOUND THEN
   a:=public.klasse_institutional_membership_authority(ctx.escola_id);
   IF ctx.actor_id IS DISTINCT FROM public.safe_auth_uid()
    OR ctx.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR NEW.escola_id IS DISTINCT FROM ctx.escola_id OR NEW.turma_id IS DISTINCT FROM ctx.turma_id
    OR NOT public.klasse_auth_session_live()
    OR NOT coalesce(a->>'membership_role'='diretor_pedagogico'
       AND a->>'user_id'=ctx.actor_id::text AND a->>'school_id'=ctx.escola_id::text
       AND (a->'capabilities' ? ctx.capability),false)
   THEN RAISE EXCEPTION 'PEDAGOGICAL_EXECUTION_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;

   IF ctx.capability='classes.create' THEN
    -- The existing AFTER INSERT hydrator runs before polo linkage. Its
    -- private context names the newly allocated UUID, actor, year and polo.
    IF TG_OP<>'INSERT' OR pg_catalog.pg_trigger_depth()<2 OR NEW.professor_id IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.turmas t
      JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
      WHERE t.id=ctx.turma_id AND t.escola_id=ctx.escola_id AND y.id=ctx.year_id
        AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
        AND NEW.curso_matriz_id=ANY(internal.curricular_cohort_matrix_ids_v1(ctx.escola_id,ctx.turma_id,NULL)))
     OR (ctx.polo_id IS NULL AND cc_security.is_enforced(ctx.escola_id))
     OR (ctx.polo_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.escola_polos po
      JOIN public.escola_user_polos up ON up.escola_id=po.escola_id AND up.polo_id=po.id
      WHERE po.escola_id=ctx.escola_id AND po.id=ctx.polo_id AND po.ativo AND up.user_id=ctx.actor_id))
    THEN RAISE EXCEPTION 'PEDAGOGICAL_HYDRATION_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
    RETURN NEW;
   ELSE
    IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
    IF NEW.curso_matriz_id IS DISTINCT FROM ctx.matrix_id
     OR OLD.professor_id IS DISTINCT FROM ctx.old_professor OR NEW.professor_id IS DISTINCT FROM ctx.new_professor
     OR (to_jsonb(NEW)-'professor_id') IS DISTINCT FROM (to_jsonb(OLD)-'professor_id')
     OR NOT coalesce(klasse_private.pedagogical_assignment_allowed(ctx.escola_id,ctx.turma_id,ctx.year_id),false)
    THEN RAISE EXCEPTION 'PEDAGOGICAL_ASSIGNMENT_CONTEXT_MISMATCH' USING ERRCODE='42501'; END IF;
    RETURN NEW;
   END IF;
  END IF;
 END IF;

 -- Original boundary, unchanged for every operation without exact context.
 IF current_user <> 'klasse_curriculum_writer' AND public.safe_auth_uid() IS NOT NULL THEN
  IF TG_OP IN ('UPDATE','DELETE') THEN
   IF public.curriculo_actor_is_director_v1(OLD.escola_id) THEN
    RAISE EXCEPTION 'DIRECTOR_REQUIRES_CANONICAL_CURRICULUM_WRITER' USING ERRCODE='42501';
   END IF;
  END IF;
  IF TG_OP IN ('UPDATE','INSERT') THEN
   IF public.curriculo_actor_is_director_v1(NEW.escola_id) THEN
    RAISE EXCEPTION 'DIRECTOR_REQUIRES_CANONICAL_CURRICULUM_WRITER' USING ERRCODE='42501';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $guard$;
COMMIT;
