-- CANDIDATE ONLY: do not install before reviewing consumers, ACLs and rollout.
-- Restore the canonical grade writer's explicit NULL contract (not a zero).
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.notas ALTER COLUMN valor DROP NOT NULL;

-- Dedicated actor-bound scope in the existing ledger; never grant DELETE or
-- allow browser clients to manufacture, inspect or modify RPC results.
CREATE POLICY professor_grade_save_reserved_scope_v1 ON public.idempotency_keys
 AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING (scope <> 'professor_grade_save_v1')
 WITH CHECK (scope <> 'professor_grade_save_v1');

CREATE FUNCTION public.klasse_professor_grade_save_v1(
 p_escola_id uuid,p_ano_letivo_id uuid,p_turma_id uuid,p_disciplina_id uuid,
 p_turma_disciplina_id uuid,p_trimestre integer,p_tipo_avaliacao text,
 p_notas jsonb,p_request_key text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := public.safe_auth_uid();
 request_key text;
 request_hash text;
 saved jsonb;
 outcome jsonb;
BEGIN
 IF actor IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id THEN
  RAISE EXCEPTION 'AUTH: Sessão ou escola inválida.' USING ERRCODE='42501';
 END IF;
 IF p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 256
   OR jsonb_typeof(p_notas) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'DATA: Pedido inválido.' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_notas) NOT BETWEEN 1 AND 50
   OR p_trimestre IS NULL OR p_trimestre NOT BETWEEN 1 AND 3 THEN
  RAISE EXCEPTION 'DATA: Lote inválido.' USING ERRCODE='22023';
 END IF;
 IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_notas) n
   WHERE jsonb_typeof(n) IS DISTINCT FROM 'object'
      OR NOT (n ?& ARRAY['aluno_id','matricula_id','valor','expected'])
      OR nullif(n->>'matricula_id','') IS NULL
      OR nullif(n->>'aluno_id','') IS NULL
      OR (n->'expected' = 'null'::jsonb AND n->'valor' = 'null'::jsonb)) THEN
  RAISE EXCEPTION 'DATA: Revisão obrigatória; não crie uma nota vazia sem registo anterior.' USING ERRCODE='22023';
 END IF;
 request_key := encode(sha256(convert_to(jsonb_build_array(actor,p_request_key)::text,'UTF8')),'hex');
 request_hash := encode(sha256(convert_to(jsonb_build_array(p_escola_id,p_ano_letivo_id,p_turma_id,
   p_disciplina_id,p_turma_disciplina_id,p_trimestre,p_tipo_avaliacao,p_notas)::text,'UTF8')),'hex');
 IF NOT pg_try_advisory_xact_lock(hashtextextended('professor_grade_save_v1:'||p_escola_id::text||':'||request_key,0)) THEN
  RAISE EXCEPTION 'GRADE_REQUEST_IN_PROGRESS: confirme o resultado ao recarregar a pauta.' USING ERRCODE='40001';
 END IF;
 -- Recheck assignment even when replaying a completed request. Only the
 -- current, direct teacher assignment in the published curriculum is valid.
 IF NOT EXISTS (
  SELECT 1 FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo AND y.ativo IS TRUE
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
  JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=t.escola_id AND pr.profile_id=actor
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
    AND cc.ano_letivo_id=y.id AND cc.status='published'
  WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.session_id=p_ano_letivo_id
    AND t.ano_letivo_id=p_ano_letivo_id AND td.id=p_turma_disciplina_id AND cm.disciplina_id=p_disciplina_id
    AND NOT EXISTS (
      SELECT 1 FROM public.turma_disciplinas other
      JOIN public.curso_matriz om ON om.id=other.curso_matriz_id AND om.escola_id=t.escola_id
        AND om.curso_id=t.curso_id AND om.classe_id=t.classe_id AND om.ativo IS TRUE
      JOIN public.curso_curriculos oc ON oc.id=om.curso_curriculo_id AND oc.escola_id=t.escola_id
        AND oc.ano_letivo_id=y.id AND oc.status='published'
      WHERE other.escola_id=t.escola_id AND other.turma_id=t.id AND other.id<>td.id AND om.disciplina_id=p_disciplina_id
    )
 ) THEN RAISE EXCEPTION 'AUTH: Atribuição docente indisponível.' USING ERRCODE='42501'; END IF;
 SELECT k.result INTO saved FROM public.idempotency_keys k
 WHERE k.escola_id=p_escola_id AND k.scope='professor_grade_save_v1' AND k.key=request_key;
 IF FOUND THEN
  IF saved->>'hash' IS DISTINCT FROM request_hash OR saved->'result' IS NULL THEN
   RAISE EXCEPTION 'GRADE_REQUEST_CONFLICT: pedido já utilizado com outros dados.' USING ERRCODE='40001';
  END IF;
  RETURN saved->'result';
 END IF;
 -- All grade validation, revision CAS, period/window guards, audit and writes
 -- remain in the existing RPC. No new grade writer and no service-role client.
 outcome := public.lancar_notas_batch(p_escola_id,p_turma_id,p_disciplina_id,p_turma_disciplina_id,
    p_trimestre,p_tipo_avaliacao,p_notas,false);
 IF outcome->>'ok' IS DISTINCT FROM 'true' THEN
  RAISE EXCEPTION 'GRADE_SAVE_NOT_CONFIRMED' USING ERRCODE='P0001';
 END IF;
 INSERT INTO public.idempotency_keys(escola_id,scope,key,result)
 VALUES(p_escola_id,'professor_grade_save_v1',request_key,jsonb_build_object('hash',request_hash,'result',outcome));
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_professor_grade_save_v1(uuid,uuid,uuid,uuid,uuid,integer,text,jsonb,text) TO authenticated;
NOTIFY pgrst,'reload schema';
