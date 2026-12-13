-- Forward-only, after school_reopening_review_read and the institutional
-- transition guard. No replacement of the transition/audit writer or RLS.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF to_regprocedure('public.school_reopening_review_v1(uuid,uuid,integer)') IS NULL
 OR to_regprocedure('public.approve_reviewed_reopening_v1(uuid,uuid,text,text,integer)') IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.excecoes_pauta'::regclass
   AND tgname='validar_transicao_excecao_pauta' AND tgfoid=to_regprocedure('public.validar_transicao_excecao_pauta()') AND tgenabled IN ('O','A') AND NOT tgisinternal)
 THEN RAISE EXCEPTION 'REOPENING_ATOMIC_BASELINE_CHANGED'; END IF;
END $guard$;

-- All academic evidence mutations, including alternate RPCs and direct DML,
-- share a school-specific transaction lock. Writers remain concurrent with
-- each other. Approval tries the exclusive lock without waiting on writers.
-- NEW and OLD schools both participate, including tenant-changing updates.
CREATE FUNCTION klasse_private.reopening_evidence_write_fence()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE before_school uuid; after_school uuid; school_id uuid;
BEGIN
 IF TG_OP<>'INSERT' THEN before_school:=(to_jsonb(OLD)->>TG_ARGV[0])::uuid; END IF;
 IF TG_OP<>'DELETE' THEN after_school:=(to_jsonb(NEW)->>TG_ARGV[0])::uuid; END IF;
 FOR school_id IN SELECT DISTINCT x FROM unnest(ARRAY[before_school,after_school]) x WHERE x IS NOT NULL ORDER BY x LOOP
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('klasse:reopening:evidence:'||school_id::text,0)) THEN
   RAISE EXCEPTION 'REOPENING_EVIDENCE_BUSY' USING ERRCODE='40001';
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_private.reopening_evidence_write_fence() FROM PUBLIC,anon,authenticated,service_role;
DO $install$
DECLARE r record; target regclass;
BEGIN
 FOR r IN SELECT * FROM (VALUES
  ('public.notas','escola_id'),('public.avaliacoes','escola_id'),
  ('public.matriculas','escola_id'),('public.alunos','escola_id'),
  ('public.turmas','escola_id'),('public.turma_disciplinas','escola_id'),
  ('public.curso_matriz','escola_id'),('public.curso_curriculos','escola_id'),
  ('public.periodos_letivos','escola_id'),('public.anos_letivos','escola_id'),
  ('public.professores','escola_id'),('public.escola_users','escola_id'),
  ('internal.matricula_curricular_opcoes','escola_id'),
  ('public.escola_turma_polos','escola_id'),('public.escola_user_polos','escola_id'),
  ('public.escola_polos','escola_id'),('cc_security.enforced_schools','escola_id'),
  ('klasse_presence_private.institutional_staff_rollout','school_id'),
  ('klasse_presence_private.school_staff_suspensions','school_id'),
  ('public.escolas','id')
 ) v(rel,school_col) LOOP
  target:=to_regclass(r.rel);
  IF target IS NULL OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=target AND attname=r.school_col AND atttypid='uuid'::regtype AND NOT attisdropped)
  THEN RAISE EXCEPTION 'REOPENING_EVIDENCE_BASELINE_CHANGED: %',r.rel; END IF;
  EXECUTE format('CREATE TRIGGER a_00_reopening_evidence_write_fence BEFORE INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION klasse_private.reopening_evidence_write_fence(%L)',target,r.school_col);
 END LOOP;
END $install$;

-- Independent fence on the existing transition, including ordinary direct
-- REST/SQL updates. No caller-supplied revision is trusted without recomputing
-- it while holding the exclusive evidence lock. Administrative grants on
-- INSERT are a distinct, existing workflow, not approval of a pending request.
CREATE FUNCTION klasse_private.guard_reviewed_reopening()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE evidence jsonb; expected text;
BEGIN
 IF OLD.status IS DISTINCT FROM 'PENDENTE' OR NEW.status IS DISTINCT FROM 'APROVADO' THEN RETURN NEW; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'REOPENING_REVIEW_REQUIRES_READ_COMMITTED' USING ERRCODE='40001'; END IF;
 expected:=nullif(current_setting('klasse.reopening_review_revision',true),'');
 IF expected IS NULL OR expected !~ '^[a-f0-9]{32}$' THEN
  RAISE EXCEPTION 'REOPENING_REVIEW_REQUIRED' USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:reopening:evidence:'||OLD.escola_id::text,0)) THEN
  RAISE EXCEPTION 'REOPENING_EVIDENCE_BUSY' USING ERRCODE='40001'; END IF;
 -- VOLATILE trigger issues a fresh READ COMMITTED query after the lock.
 SELECT public.school_reopening_review_v1(OLD.escola_id,OLD.id,0) INTO evidence;
 IF NOT coalesce((evidence->>'can_approve')::boolean,false) OR evidence->>'revision' IS DISTINCT FROM expected
 OR OLD.user_id IS NOT DISTINCT FROM auth.uid() OR OLD.expira_em<=clock_timestamp() THEN
  RAISE EXCEPTION 'REOPENING_REVIEW_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_private.guard_reviewed_reopening() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zz_reopening_review_fence BEFORE UPDATE ON public.excecoes_pauta
FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_reviewed_reopening();

-- Invoker adapter to transmit evidence to the same row transition, preserving
-- RLS and the installed transition/audit triggers. No second state machine.
CREATE FUNCTION public.approve_reviewed_reopening_v1(p_school uuid,p_request uuid,p_revision text,p_reason text,p_hours integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb; previous text:=current_setting('klasse.reopening_review_revision',true);
BEGIN
 IF auth.uid() IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM true
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id() THEN RAISE EXCEPTION 'REOPENING_REVIEW_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_revision IS NULL OR p_revision !~ '^[a-f0-9]{32}$'
 OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 1000 OR p_hours IS NULL OR p_hours NOT BETWEEN 1 AND 24
 THEN RAISE EXCEPTION 'REOPENING_REVIEW_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM set_config('klasse.reopening_review_revision',p_revision,true);
 UPDATE public.excecoes_pauta e SET status='APROVADO',aprovado_por=auth.uid(),decidido_em=clock_timestamp(),
  decisao_motivo=btrim(p_reason),expira_em=clock_timestamp()+make_interval(hours=>p_hours)
 WHERE e.escola_id=p_school AND e.id=p_request AND e.status='PENDENTE' AND e.user_id<>auth.uid() AND e.expira_em>clock_timestamp()
 RETURNING jsonb_build_object('id',e.id,'status',e.status,'expira_em',e.expira_em,'decidido_em',e.decidido_em,'decisao_motivo',e.decisao_motivo) INTO result;
 PERFORM set_config('klasse.reopening_review_revision',coalesce(previous,''),true);
 IF result IS NULL THEN RAISE EXCEPTION 'REOPENING_REVIEW_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.approve_reviewed_reopening_v1(uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.approve_reviewed_reopening_v1(uuid,uuid,text,text,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
