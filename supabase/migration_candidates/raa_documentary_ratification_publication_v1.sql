-- CANDIDATE: after raa_documentary_evidence_boundary_v1 and raa_exam_target_isolation_v1.
-- Owner-only operations. Keep both activation gates until actual Storage/API/RAA integration is homologated.
BEGIN;
ALTER TABLE public.dependencias_academicas_transicao
 ADD COLUMN historico_transitado_origem_id uuid REFERENCES public.historico_transitado_anos(id) ON DELETE RESTRICT,
 ADD COLUMN origem_documental jsonb;
ALTER TABLE public.dependencias_academicas_transicao ALTER COLUMN matricula_origem_id DROP NOT NULL;
ALTER TABLE public.dependencias_academicas_transicao
 ADD CONSTRAINT raa_dependency_origin_exclusive_v1 CHECK (
  (matricula_origem_id IS NOT NULL AND historico_transitado_origem_id IS NULL AND origem_documental IS NULL)
  OR (matricula_origem_id IS NULL AND historico_transitado_origem_id IS NOT NULL
    AND turma_disciplina_origem_id IS NULL AND origem_documental IS NOT NULL
    AND jsonb_typeof(origem_documental)='object')),
 ADD CONSTRAINT raa_documentary_dependency_activation_gate_v1 CHECK (historico_transitado_origem_id IS NULL);
CREATE UNIQUE INDEX raa_documentary_dependency_identity_v1
 ON public.dependencias_academicas_transicao(escola_id,aluno_id,historico_transitado_origem_id,disciplina_id)
 WHERE historico_transitado_origem_id IS NOT NULL;

-- Keep a separate session target as well: publishing a documentary exam must
-- not publish a regular class exam. No new exam types, no new tables.
ALTER TABLE public.exame_sessoes ADD COLUMN dependencia_id uuid
 REFERENCES public.dependencias_academicas_transicao(id) ON DELETE RESTRICT;
ALTER TABLE public.exame_sessoes ADD CONSTRAINT raa_documentary_session_target_v1
 CHECK (dependencia_id IS NULL OR (turma_id IS NULL AND tipo='extraordinario'));
-- Initial rollout allows only one dedicated session per dependency; reopening
-- or a new attempt requires an explicit audited lifecycle rather than overwriting.
CREATE UNIQUE INDEX raa_documentary_session_unique_v1 ON public.exame_sessoes(dependencia_id)
 WHERE dependencia_id IS NOT NULL AND estado IN ('rascunho','aberta');
CREATE FUNCTION internal.raa_documentary_session_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.dependencia_id IS NOT NULL THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_SESSION_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF (OLD.dependencia_id IS NOT NULL OR NEW.dependencia_id IS NOT NULL)
   AND (OLD.id,OLD.escola_id,OLD.turma_id,OLD.ano_letivo_id,OLD.tipo,OLD.dependencia_id)
    IS DISTINCT FROM (NEW.id,NEW.escola_id,NEW.turma_id,NEW.ano_letivo_id,NEW.tipo,NEW.dependencia_id)
 THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_SESSION_IMMUTABLE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_documentary_session_immutable_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_documentary_session_immutable_v1 BEFORE UPDATE OR DELETE ON public.exame_sessoes
 FOR EACH ROW EXECUTE FUNCTION internal.raa_documentary_session_immutable_v1();
CREATE POLICY raa_documentary_session_boundary_v1 ON public.exame_sessoes
 AS RESTRICTIVE FOR ALL TO authenticated USING (dependencia_id IS NULL)
 WITH CHECK (dependencia_id IS NULL);
CREATE POLICY raa_documentary_component_boundary_v1 ON public.exame_componentes
 AS RESTRICTIVE FOR ALL TO authenticated
 USING (EXISTS(SELECT 1 FROM public.exame_sessoes s WHERE s.id=exame_sessao_id
    AND s.escola_id=exame_componentes.escola_id AND s.dependencia_id IS NULL))
 WITH CHECK (EXISTS(SELECT 1 FROM public.exame_sessoes s WHERE s.id=exame_sessao_id
    AND s.escola_id=exame_componentes.escola_id AND s.dependencia_id IS NULL));
-- No portal access to raw documentary provenance. Existing regular reads unaffected.
CREATE POLICY raa_documentary_dependency_boundary_v1 ON public.dependencias_academicas_transicao
 AS RESTRICTIVE FOR SELECT TO authenticated
 USING (historico_transitado_origem_id IS NULL OR
   (public.current_tenant_escola_id()=escola_id AND
    public.raa_has_exact_school_role(escola_id,ARRAY['diretor','admin','admin_escola','staff_admin','admin_secretaria'])));

CREATE FUNCTION internal.raa_documentary_require_actor_v1(p_escola uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid:=auth.uid();
BEGIN
 IF a IS NULL OR p_escola IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola
   OR NOT coalesce(public.raa_has_exact_school_role(p_escola,ARRAY['diretor','admin','admin_escola','staff_admin','admin_secretaria']),false)
 THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN a;
END $$;

-- Trusted caller must have reviewed the actual file and hashed the bytes before
-- invoking this function. The protected archive is verified by the existing helper.
CREATE FUNCTION internal.raa_ratify_documentary_dependency_v1(
 p_escola uuid,p_aluno uuid,p_historico uuid,p_disciplina uuid,p_destino uuid,
 p_object uuid,p_version text,p_sha256 text,p_escola_origem text,p_referencia text,p_motivo text,p_candidatura uuid DEFAULT NULL,p_source_path text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; h public.historico_transitado_anos%ROWTYPE; m public.matriculas%ROWTYPE;
 snapshot jsonb; regime jsonb; cl record; dep public.dependencias_academicas_transicao%ROWTYPE;
 n integer; matrix_id uuid;
BEGIN
 a:=internal.raa_documentary_require_actor_v1(p_escola);
 IF length(btrim(coalesce(p_escola_origem,''))) NOT BETWEEN 3 AND 200
 OR length(btrim(coalesce(p_referencia,''))) NOT BETWEEN 8 AND 200
 OR length(btrim(coalesce(p_motivo,''))) NOT BETWEEN 15 AND 1000
 THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 -- Same serialization point for repeated decisions and historical review.
 SELECT * INTO h FROM public.historico_transitado_anos
 WHERE id=p_historico AND escola_id=p_escola AND aluno_id=p_aluno FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_SOURCE_INVALID' USING ERRCODE='23514'; END IF;
 snapshot:=internal.raa_documentary_evidence_snapshot_v1(p_escola,p_aluno,p_historico,p_disciplina,p_object,p_version,p_sha256);
 SELECT * INTO m FROM public.matriculas WHERE id=p_destino AND escola_id=p_escola AND aluno_id=p_aluno FOR SHARE;
 IF NOT FOUND OR NOT m.ativo OR m.status IS DISTINCT FROM 'ativo' OR m.ano_letivo IS NULL OR m.ano_letivo<=h.ano_letivo
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=m.session_id AND y.escola_id=p_escola AND y.ano=m.ano_letivo AND y.ativo)
 OR EXISTS(SELECT 1 FROM public.matriculas old WHERE old.escola_id=p_escola AND old.aluno_id=p_aluno AND old.ano_letivo=h.ano_letivo)
 THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_DESTINATION_OR_INTERNAL_SOURCE' USING ERRCODE='23514'; END IF;
 -- Fail closed on unclassified programmes; initial scope is official general secondary education only.
 SELECT c.numero,c.nome,c.nivel,cu.curriculum_key INTO cl FROM public.classes c
 JOIN public.cursos cu ON cu.id=c.curso_id AND cu.escola_id=c.escola_id
 WHERE c.id=h.classe_id AND c.escola_id=p_escola AND c.curso_id=h.curso_id;
 IF NOT FOUND OR cl.numero IS NULL OR cl.numero NOT BETWEEN 7 AND 12
 OR cl.curriculum_key IS NULL OR cl.curriculum_key NOT IN ('esg_ciclo1','esg_puniv_cch','esg_puniv_cej','esg_puniv_cfb')
 THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_REGIME_UNSUPPORTED' USING ERRCODE='23514'; END IF;
 SELECT count(*)::integer,(array_agg(cm.id ORDER BY cm.id))[1] INTO n,matrix_id
 FROM public.curso_matriz cm JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id
 AND cc.escola_id=cm.escola_id AND cc.curso_id=cm.curso_id
 WHERE cm.escola_id=p_escola AND cm.classe_id=h.classe_id AND cm.curso_id=h.curso_id
 AND cc.ano_letivo_id=h.ano_letivo_id AND cc.status::text='published' AND cm.ativo
 AND coalesce(cm.avaliacao_disciplina_id,cm.disciplina_id)=p_disciplina;
 IF n<>1 THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_CURRICULUM_AMBIGUOUS' USING ERRCODE='23514'; END IF;
 regime:=public.resolve_regime_academico_atributos('secundario',cl.numero,NULL,NULL,cl.nome,cl.nivel,cl.curriculum_key);
 IF regime->>'escala' IS DISTINCT FROM 'quantitativa_secundario' THEN
  RAISE EXCEPTION 'RAA_DOCUMENTARY_REGIME_UNSUPPORTED' USING ERRCODE='23514'; END IF;
 snapshot:=snapshot || jsonb_build_object('estabelecimento_origem',btrim(p_escola_origem),
   'referencia_documental',btrim(p_referencia),'motivo',btrim(p_motivo),'regime',regime,
   'curso_matriz_id',matrix_id,'decisao','dependencia_comprovada','candidatura_id',p_candidatura,'source_path',p_source_path);
 SELECT * INTO dep FROM public.dependencias_academicas_transicao WHERE escola_id=p_escola AND aluno_id=p_aluno
 AND historico_transitado_origem_id=p_historico AND disciplina_id=p_disciplina FOR UPDATE;
 IF FOUND THEN
  IF (dep.origem_documental - 'conferido_por') IS DISTINCT FROM (snapshot - 'conferido_por')
  OR dep.matricula_destino_id IS DISTINCT FROM p_destino OR dep.status='cancelada'
  THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_CONFLICT_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
  RETURN dep.id;
 END IF;
 INSERT INTO public.dependencias_academicas_transicao(
 escola_id,aluno_id,matricula_origem_id,matricula_destino_id,disciplina_id,historico_transitado_origem_id,
 origem_documental,status,raa_decision_origem,raa_motivo_origem,resultado_snapshot,updated_by)
 VALUES(p_escola,p_aluno,NULL,p_destino,p_disciplina,p_historico,snapshot,'pendente',
 'dependencia_documental_ratificada','documento_conferido','{}'::jsonb,a) RETURNING * INTO dep;
 RETURN dep.id;
END $$;

-- Only the existing academic result columns may evolve. The origin and evidence
-- stay immutable; a formal revocation/replacement policy must precede deletion.
CREATE FUNCTION internal.raa_documentary_origin_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.historico_transitado_origem_id IS NOT NULL THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_ORIGIN_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF (OLD.escola_id,OLD.aluno_id,OLD.matricula_origem_id,OLD.historico_transitado_origem_id,
       OLD.disciplina_id,OLD.origem_documental)
    IS DISTINCT FROM (NEW.escola_id,NEW.aluno_id,NEW.matricula_origem_id,NEW.historico_transitado_origem_id,
       NEW.disciplina_id,NEW.origem_documental)
  THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_ORIGIN_IMMUTABLE' USING ERRCODE='23514'; END IF;
 ELSIF TG_OP='UPDATE' AND NEW.historico_transitado_origem_id IS NOT NULL THEN
   RAISE EXCEPTION 'RAA_DOCUMENTARY_ORIGIN_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER raa_documentary_origin_immutable_v1 BEFORE UPDATE OR DELETE ON public.dependencias_academicas_transicao
 FOR EACH ROW EXECUTE FUNCTION internal.raa_documentary_origin_immutable_v1();

-- Owner-only publication projection. The session is published by the official
-- session workflow; a dependency cannot borrow a regular session or another target.
CREATE FUNCTION internal.raa_publish_documentary_dependency_v1(p_escola uuid,p_dependencia uuid,p_sessao uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; dep public.dependencias_academicas_transicao%ROWTYPE; s public.exame_sessoes%ROWTYPE;
 m public.matriculas%ROWTYPE; x record; nota numeric; result jsonb; evidence jsonb;
BEGIN
 a:=internal.raa_documentary_require_actor_v1(p_escola);
 SELECT * INTO s FROM public.exame_sessoes WHERE id=p_sessao AND escola_id=p_escola
 AND dependencia_id=p_dependencia AND turma_id IS NULL AND tipo='extraordinario' FOR UPDATE;
 IF NOT FOUND OR s.estado NOT IN ('publicada','encerrada','cancelada') THEN
  RAISE EXCEPTION 'RAA_DOCUMENTARY_SESSION_NOT_PUBLISHED' USING ERRCODE='23514'; END IF;
 SELECT * INTO dep FROM public.dependencias_academicas_transicao WHERE id=p_dependencia
 AND escola_id=p_escola AND historico_transitado_origem_id IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR dep.status='cancelada' THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_DEPENDENCY_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=dep.matricula_destino_id AND escola_id=p_escola
 AND aluno_id=dep.aluno_id FOR SHARE;
 IF NOT FOUND OR m.session_id IS DISTINCT FROM s.ano_letivo_id THEN
  RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 IF dep.origem_documental#>>'{regime,escala}' IS DISTINCT FROM 'quantitativa_secundario' THEN
  RAISE EXCEPTION 'RAA_DOCUMENTARY_REGIME_UNSUPPORTED' USING ERRCODE='23514'; END IF;
 -- Do not overwrite a result with an older or unrelated attempt.
 IF dep.exame_sessao_id IS DISTINCT FROM s.id THEN
  RAISE EXCEPTION 'RAA_DOCUMENTARY_ATTEMPT_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 IF s.estado<>'cancelada' THEN
  evidence:=internal.raa_documentary_evidence_snapshot_v1(p_escola,dep.aluno_id,dep.historico_transitado_origem_id,dep.disciplina_id,
   (dep.origem_documental->>'archive_object_id')::uuid,dep.origem_documental->>'archive_object_version',dep.origem_documental->>'sha256');
  IF NOT (dep.origem_documental @> (evidence - 'conferido_por')) THEN
   RAISE EXCEPTION 'RAA_DOCUMENTARY_SOURCE_CHANGED_REVIEW_REQUIRED' USING ERRCODE='23514'; END IF;
 END IF;
 IF s.estado='cancelada' THEN
  result:=jsonb_build_object('status','pendente_dados','motivo','sessao_cancelada');
 ELSE
  IF EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.exame_sessao_id=s.id
    AND (er.escola_id IS DISTINCT FROM p_escola OR er.dependencia_id IS DISTINCT FROM dep.id
    OR er.matricula_id IS DISTINCT FROM m.id OR er.aluno_id IS DISTINCT FROM m.aluno_id
    OR er.turma_disciplina_id IS NOT NULL))
  OR EXISTS(SELECT 1 FROM public.exame_componentes ec WHERE ec.exame_sessao_id=s.id
     AND (ec.escola_id IS DISTINCT FROM p_escola OR ec.nota_max<>20))
  THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
  SELECT * INTO x FROM internal.raa_exam_component_summary_v1(p_escola,s.id,m.id,NULL,dep.id);
  IF x.total_componentes=0 OR x.componentes_completos<>x.total_componentes OR x.nota IS NULL
   OR EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.exame_sessao_id=s.id AND er.estado<>'validado')
  THEN result:=jsonb_build_object('status','pendente_formula','motivo','componentes_por_validar');
  ELSE
   nota:=round(x.nota,1);
   result:=jsonb_build_object('status',CASE WHEN nota>=10 THEN 'aprovado' ELSE 'reprovado' END,
    'nota',nota,'motivo','exame_substitutivo_resolvido','exame_sessao_id',s.id,
    'regime',dep.origem_documental->'regime');
  END IF;
 END IF;
 UPDATE public.dependencias_academicas_transicao SET
  status=CASE result->>'status' WHEN 'aprovado' THEN 'resolvida_aprovada' WHEN 'reprovado' THEN 'resolvida_reprovada' ELSE 'pendente' END,
  resultado_status=result->>'status',resultado_nota=nota,resultado_motivo=result->>'motivo',
  fonte_resolucao='extraordinario',exame_sessao_id=s.id,resultado_snapshot=result,
  resolvido_em=CASE WHEN nota IS NULL THEN NULL ELSE coalesce(resolvido_em,now()) END,
  ultima_sincronizacao_em=now(),updated_at=now(),updated_by=a
 WHERE id=dep.id AND escola_id=p_escola;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION internal.raa_documentary_require_actor_v1(uuid),
 internal.raa_ratify_documentary_dependency_v1(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,uuid,text),
 internal.raa_documentary_origin_immutable_v1(),
 internal.raa_publish_documentary_dependency_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.raa_assert_exam_result_context_v2()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_m public.matriculas%ROWTYPE;
  v_s public.exame_sessoes%ROWTYPE;
  v_cd public.exame_componentes%ROWTYPE;
  v_td public.turma_disciplinas%ROWTYPE;
BEGIN
  -- An external result must never use the regular guard's curricular target.
  IF TG_OP='UPDATE' AND OLD.dependencia_id IS DISTINCT FROM NEW.dependencia_id THEN
    RAISE EXCEPTION 'RAA_EXAM_TARGET_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NEW.dependencia_id IS NOT NULL THEN
    PERFORM internal.raa_documentary_require_actor_v1(NEW.escola_id);
    SELECT * INTO v_m FROM public.matriculas WHERE id=NEW.matricula_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_s FROM public.exame_sessoes WHERE id=NEW.exame_sessao_id AND escola_id=NEW.escola_id FOR SHARE;
    SELECT * INTO v_cd FROM public.exame_componentes WHERE id=NEW.exame_componente_id AND escola_id=NEW.escola_id;
    IF v_m.id IS NULL OR v_s.id IS NULL OR v_cd.id IS NULL
      OR v_m.aluno_id IS DISTINCT FROM NEW.aluno_id
      OR v_m.session_id IS DISTINCT FROM v_s.ano_letivo_id
      OR v_s.dependencia_id IS DISTINCT FROM NEW.dependencia_id OR v_s.turma_id IS NOT NULL
      OR v_s.tipo IS DISTINCT FROM 'extraordinario' OR NEW.turma_disciplina_id IS NOT NULL
      OR v_cd.exame_sessao_id IS DISTINCT FROM v_s.id OR v_cd.nota_max<>20
      OR NEW.nota IS NULL OR NEW.nota<0 OR NEW.nota>20
      OR NOT EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao d
         WHERE d.id=NEW.dependencia_id AND d.escola_id=NEW.escola_id AND d.aluno_id=NEW.aluno_id
           AND d.matricula_destino_id=NEW.matricula_id AND d.historico_transitado_origem_id IS NOT NULL
           AND d.status<>'cancelada' AND d.exame_sessao_id=NEW.exame_sessao_id)
    THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN
      IF v_m.status IS DISTINCT FROM 'ativo' OR NOT v_m.ativo OR v_s.estado<>'aberta'
        OR v_s.data_inicio>(now() AT TIME ZONE 'Africa/Luanda')::date
        OR NEW.estado<>'submetido' OR NEW.lancado_por IS DISTINCT FROM auth.uid()
      THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_SUBMISSION_INVALID' USING ERRCODE='23514'; END IF;
    ELSE
      IF v_s.estado<>'aberta' OR OLD.estado<>'submetido' OR NEW.estado NOT IN ('validado','anulado')
        OR (NEW.id,NEW.escola_id,NEW.exame_sessao_id,NEW.exame_componente_id,NEW.matricula_id,NEW.aluno_id,NEW.turma_disciplina_id,NEW.nota,NEW.lancado_por)
          IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.exame_sessao_id,OLD.exame_componente_id,OLD.matricula_id,OLD.aluno_id,OLD.turma_disciplina_id,OLD.nota,OLD.lancado_por)
      THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_RESULT_IMMUTABLE' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.exame_sessoes s WHERE s.id=NEW.exame_sessao_id AND s.dependencia_id IS NOT NULL) THEN
    RAISE EXCEPTION 'RAA_REGULAR_RESULT_IN_DOCUMENTARY_SESSION' USING ERRCODE='23514';
  END IF;
  IF coalesce(public.raa_lock_exam_session(NEW.escola_id,NEW.exame_sessao_id),'') NOT IN ('aberta','publicada') THEN
    RAISE EXCEPTION 'EXAM_SESSION_LOCKED' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    SELECT * INTO v_m FROM public.matriculas WHERE id=NEW.matricula_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_s FROM public.exame_sessoes WHERE id=NEW.exame_sessao_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_cd FROM public.exame_componentes WHERE id=NEW.exame_componente_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_td FROM public.turma_disciplinas WHERE id=NEW.turma_disciplina_id AND escola_id=NEW.escola_id;
    IF v_m.id IS NULL OR v_s.id IS NULL OR v_cd.id IS NULL OR v_td.id IS NULL
      OR v_m.aluno_id IS DISTINCT FROM NEW.aluno_id
      OR v_m.turma_id IS DISTINCT FROM v_td.turma_id
      OR v_m.session_id IS DISTINCT FROM v_s.ano_letivo_id
      OR (v_s.turma_id IS NOT NULL AND v_s.turma_id IS DISTINCT FROM v_m.turma_id)
      OR v_cd.exame_sessao_id IS DISTINCT FROM v_s.id
      OR v_m.status <> 'ativo'
      OR v_s.estado NOT IN ('aberta','publicada')
      OR NEW.estado <> 'submetido'
      OR NEW.nota IS NULL OR NEW.nota < 0 OR NEW.nota > v_cd.nota_max THEN
      RAISE EXCEPTION 'Resultado de exame sem vínculo/estado/escala legal' USING ERRCODE='23514';
    END IF;
    IF (SELECT auth.uid()) IS NOT NULL AND NEW.lancado_por IS DISTINCT FROM (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'Executor do lançamento difere do utilizador autenticado' USING ERRCODE='42501';
    END IF;
  ELSIF TG_OP='UPDATE' THEN
    IF OLD.estado <> 'submetido' OR NEW.estado NOT IN ('submetido','validado','anulado')
      OR (NEW.id,NEW.escola_id,NEW.exame_sessao_id,NEW.exame_componente_id,
          NEW.matricula_id,NEW.aluno_id,NEW.turma_disciplina_id,NEW.nota,NEW.lancado_por)
      IS DISTINCT FROM
         (OLD.id,OLD.escola_id,OLD.exame_sessao_id,OLD.exame_componente_id,
          OLD.matricula_id,OLD.aluno_id,OLD.turma_disciplina_id,OLD.nota,OLD.lancado_por) THEN
      RAISE EXCEPTION 'Resultado submetido é imutável: use a validação oficial' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;
-- Dedicated session publication is atomic with the existing dependency projection.
-- No API grant yet; all calls must be integrated with a trusted authenticated writer.
CREATE FUNCTION internal.raa_commit_documentary_exam_v1(p_escola uuid,p_dependencia uuid,p_sessao uuid,p_acao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; s public.exame_sessoes%ROWTYPE; dep public.dependencias_academicas_transicao%ROWTYPE; x record; r jsonb;
BEGIN
 a:=internal.raa_documentary_require_actor_v1(p_escola);
 SELECT * INTO s FROM public.exame_sessoes WHERE id=p_sessao AND escola_id=p_escola
  AND dependencia_id=p_dependencia AND turma_id IS NULL AND tipo='extraordinario' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_SESSION_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO dep FROM public.dependencias_academicas_transicao WHERE id=p_dependencia AND escola_id=p_escola
  AND historico_transitado_origem_id IS NOT NULL AND status<>'cancelada' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_DEPENDENCY_INVALID' USING ERRCODE='23514'; END IF;
 IF p_acao='publicar' THEN
  IF s.estado NOT IN ('aberta','publicada') THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_SESSION_INVALID' USING ERRCODE='23514'; END IF;
  SELECT * INTO x FROM internal.raa_exam_component_summary_v1(p_escola,s.id,dep.matricula_destino_id,NULL,dep.id);
  IF x.total_componentes=0 OR x.componentes_completos<>x.total_componentes OR x.nota IS NULL
   OR EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.exame_sessao_id=s.id AND er.estado<>'validado')
  THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_COMPONENTS_NOT_VALIDATED' USING ERRCODE='23514'; END IF;
  IF s.estado='aberta' THEN UPDATE public.exame_sessoes SET estado='publicada',updated_at=now(),updated_by=a WHERE id=s.id; END IF;
 ELSIF p_acao='cancelar' THEN
  IF s.estado NOT IN ('publicada','cancelada') THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_SESSION_INVALID' USING ERRCODE='23514'; END IF;
  IF s.estado='publicada' THEN UPDATE public.exame_sessoes SET estado='cancelada',updated_at=now(),updated_by=a WHERE id=s.id; END IF;
 ELSE RAISE EXCEPTION 'RAA_DOCUMENTARY_ACTION_INVALID' USING ERRCODE='22023';
 END IF;
 r:=internal.raa_publish_documentary_dependency_v1(p_escola,dep.id,s.id);
 IF p_acao='publicar' AND r->>'status' NOT IN ('aprovado','reprovado') THEN
  RAISE EXCEPTION 'RAA_DOCUMENTARY_PUBLICATION_INCOMPLETE' USING ERRCODE='23514';
 END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION internal.raa_commit_documentary_exam_v1(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
