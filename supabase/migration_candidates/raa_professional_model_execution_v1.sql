-- CANDIDATE ONLY. After documentary, professional, typed-default and
-- offering inheritance candidates. Keep all existing activation gates.
BEGIN;
-- Resolve same-type default by course, then school, without a client-supplied
-- model id. Private helper is used by the trusted publication writer.
CREATE FUNCTION internal.raa_professional_default_snapshot_v1(p_escola uuid,p_curso uuid,p_tipo text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE m public.modelos_avaliacao%ROWTYPE;
BEGIN
 IF p_tipo IS NULL OR p_tipo NOT IN ('pap','estagio') OR p_curso IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.cursos c WHERE c.id=p_curso AND c.escola_id=p_escola)
 THEN RAISE EXCEPTION 'RAA_PROFESSIONAL_MODEL_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.modelos_avaliacao WHERE escola_id=p_escola AND tipo=p_tipo
 AND is_default IS TRUE AND (curso_id=p_curso OR curso_id IS NULL)
 ORDER BY (curso_id IS NOT NULL) DESC,id LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('version',1,'tipo',m.tipo,'estado','resolvido','modelo_id',m.id,
 'origem',CASE WHEN m.curso_id IS NULL THEN 'escola' ELSE 'curso' END,
 'componentes',m.componentes,'regras',m.regras,'formula',m.formula);
END $$;
REVOKE ALL ON FUNCTION internal.raa_professional_default_snapshot_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION internal.raa_publish_pap_act_v1(p_escola uuid,p_matricula uuid,p_sessao uuid,
 p_object uuid,p_version text,p_sha256 text,p_referencia text,p_data date,p_decisao text,p_nota numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; m public.matriculas%ROWTYPE; s public.exame_sessoes%ROWTYPE; acta jsonb; cid uuid; grade numeric; model jsonb; course uuid;
BEGIN
 a:=internal.raa_documentary_require_actor_v1(p_escola);
 IF p_nota IS NULL OR p_nota<0 OR p_nota>20 THEN RAISE EXCEPTION 'RAA_PAP_GRADE_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula AND escola_id=p_escola FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_PAP_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 IF p_data IS NULL OR p_data>(now() AT TIME ZONE 'Africa/Luanda')::date
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=m.session_id AND y.escola_id=p_escola
  AND y.ano=m.ano_letivo AND p_data BETWEEN y.data_inicio AND y.data_fim)
 THEN RAISE EXCEPTION 'RAA_PAP_ACT_DATE_INVALID' USING ERRCODE='23514'; END IF;
 acta:=internal.raa_pap_act_snapshot_v1(p_escola,p_matricula,p_sessao,p_object,p_version,p_sha256,p_referencia,p_data,p_decisao);
 SELECT * INTO s FROM public.exame_sessoes WHERE pap_matricula_id=m.id AND tipo='pap' FOR UPDATE;
 IF FOUND THEN
  SELECT nota INTO grade FROM public.exame_resultados WHERE escola_id=p_escola AND exame_sessao_id=s.id
    AND matricula_id=m.id AND alvo_pap AND estado='validado';
  IF s.id IS DISTINCT FROM p_sessao OR s.escola_id IS DISTINCT FROM p_escola OR s.estado<>'publicada'
   OR (s.pap_acta-ARRAY['conferido_por','modelo_pap']) IS DISTINCT FROM (acta-'conferido_por') OR grade IS DISTINCT FROM p_nota
  THEN RAISE EXCEPTION 'RAA_PAP_FORMAL_CORRECTION_REQUIRED' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('sessao_id',s.id,'estado','publicada','reused',true,'autoriza_conclusao',false);
 END IF;
 SELECT t.curso_id INTO course FROM public.turmas t WHERE t.id=m.turma_id AND t.escola_id=p_escola AND t.session_id=m.session_id;
 model:=internal.raa_professional_default_snapshot_v1(p_escola,course,'pap');
 IF model IS NULL THEN RAISE EXCEPTION 'RAA_PAP_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
 acta:=acta||jsonb_build_object('modelo_pap',model);
 INSERT INTO public.exame_sessoes(id,escola_id,ano_letivo_id,turma_id,tipo,modalidade,estado,data_inicio,data_fim,created_by,pap_matricula_id,pap_acta,pap_policy_version_id)
 VALUES(p_sessao,p_escola,m.session_id,NULL,'pap','simples','aberta',p_data,
 p_data,a,m.id,acta,(acta->>'policy_version_id')::uuid);
 INSERT INTO public.exame_componentes(escola_id,exame_sessao_id,codigo,peso,nota_max)
 VALUES(p_escola,p_sessao,'classificacao_juri',1,20) RETURNING id INTO cid;
 INSERT INTO public.exame_resultados(escola_id,exame_sessao_id,exame_componente_id,matricula_id,aluno_id,estado,nota,lancado_por,lancado_em,alvo_pap)
 VALUES(p_escola,p_sessao,cid,m.id,m.aluno_id,'submetido',p_nota,a,now(),true);
 UPDATE public.exame_resultados SET estado='validado',updated_by=a WHERE exame_sessao_id=p_sessao AND alvo_pap AND escola_id=p_escola;
 UPDATE public.exame_sessoes SET estado='publicada',updated_at=now(),updated_by=a WHERE id=p_sessao AND escola_id=p_escola;
 RETURN jsonb_build_object('sessao_id',p_sessao,'estado','publicada','autoriza_conclusao',false);
END $$;
-- Freeze the actual school model in the official jury act. The model is
-- evidence, not permission to derive a national grade or replace the jury.
-- Existing candidate publication guards freeze pap_acta on UPDATE.
CREATE FUNCTION internal.raa_pap_model_publication_check_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.tipo='pap' AND NEW.estado='publicada' AND (
 NEW.pap_acta#>>'{modelo_pap,tipo}' IS DISTINCT FROM 'pap'
 OR NEW.pap_acta#>>'{modelo_pap,estado}' IS DISTINCT FROM 'resolvido'
 OR NEW.pap_acta#>>'{modelo_pap,modelo_id}' IS NULL)
 THEN RAISE EXCEPTION 'RAA_PAP_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_pap_model_publication_check_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER raa_pap_model_publication_check_v1 BEFORE INSERT OR UPDATE ON public.exame_sessoes
 FOR EACH ROW EXECUTE FUNCTION internal.raa_pap_model_publication_check_v1();

-- Normalize only explicitly configured model components. Never invent
-- professional weights, codes or a period. Canonical assessment scale 0–20.
CREATE FUNCTION internal.raa_stage_instruments_v1(p_snapshot jsonb)
RETURNS TABLE(code text,peso numeric) LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE items jsonb; item jsonb; n text; w numeric; seen text[]:=ARRAY[]::text[]; total numeric:=0;
BEGIN
 IF p_snapshot->>'tipo' IS DISTINCT FROM 'estagio' OR p_snapshot->>'estado' IS DISTINCT FROM 'resolvido'
 THEN RAISE EXCEPTION 'RAA_STAGE_MODEL_REQUIRED' USING ERRCODE='23514'; END IF;
 items:=CASE WHEN jsonb_typeof(p_snapshot#>'{formula,componentes}')='array' AND jsonb_array_length(p_snapshot#>'{formula,componentes}')>0 THEN p_snapshot#>'{formula,componentes}'
 WHEN jsonb_typeof(p_snapshot#>'{formula,components}')='array' AND jsonb_array_length(p_snapshot#>'{formula,components}')>0 THEN p_snapshot#>'{formula,components}'
 WHEN jsonb_typeof(p_snapshot->'componentes')='array' THEN p_snapshot->'componentes'
 ELSE p_snapshot#>'{componentes,componentes}' END;
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 30
 THEN RAISE EXCEPTION 'RAA_STAGE_COMPONENTS_INVALID' USING ERRCODE='23514'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
  IF item->'ativo'='false'::jsonb THEN CONTINUE; END IF;
  n:=upper(btrim(coalesce(item->>'code','')));
  IF n !~ '^[A-Z][A-Z0-9_]{0,39}$' OR n=ANY(seen) OR n IN ('MAC','NPP','NPT','PT')
   OR jsonb_typeof(item->'peso') IS DISTINCT FROM 'number'
  THEN RAISE EXCEPTION 'RAA_STAGE_COMPONENTS_INVALID' USING ERRCODE='23514'; END IF;
  w:=(item->>'peso')::numeric;
  IF w<=0 OR w>100 THEN RAISE EXCEPTION 'RAA_STAGE_COMPONENTS_INVALID' USING ERRCODE='23514'; END IF;
  seen:=array_append(seen,n); total:=total+w; code:=n; peso:=w; RETURN NEXT;
 END LOOP;
 IF total<>100 THEN RAISE EXCEPTION 'RAA_STAGE_WEIGHTS_INVALID' USING ERRCODE='23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION internal.raa_stage_instruments_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Self-service: prepare only one exact offering and one explicit official
-- period. No mass rewrite, no caller-supplied model, grades or weights.
CREATE FUNCTION internal.raa_prepare_stage_v1(p_escola uuid,p_matricula uuid,p_td uuid,p_periodo uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; m public.matriculas%ROWTYPE; t public.turmas%ROWTYPE; td public.turma_disciplinas%ROWTYPE;
 cm public.curso_matriz%ROWTYPE; y public.anos_letivos%ROWTYPE; p public.periodos_letivos%ROWTYPE;
 snap jsonb; n integer; before_model jsonb;
 legacy_ids uuid[]; legacy_rows jsonb; new_rows jsonb; removed integer:=0;
 permit_name constant text:='raa_stage_reconciliation_scope';
BEGIN
 actor:=internal.raa_documentary_require_actor_v1(p_escola);
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.modelos_avaliacao'::regclass
 AND conname='raa_typed_model_default_activation_gate_v1') THEN
 RAISE EXCEPTION 'RAA_STAGE_ACTIVATION_PENDING' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula AND escola_id=p_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=m.turma_id AND escola_id=p_escola;
 IF NOT FOUND OR t.ano_letivo_id IS DISTINCT FROM m.session_id THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_escola::text||':'||t.curso_id::text||':'||t.ano_letivo_id::text,0));
 SELECT * INTO t FROM public.turmas WHERE id=m.turma_id AND escola_id=p_escola FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.matriculas x WHERE x.id=m.id AND x.escola_id=p_escola AND x.turma_id=t.id
 AND x.session_id=t.ano_letivo_id AND x.ativo AND x.status='ativo')
 THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO y FROM public.anos_letivos WHERE id=t.ano_letivo_id AND escola_id=p_escola FOR SHARE;
 IF NOT FOUND OR NOT coalesce(y.ativo,false) OR t.status_fecho IS DISTINCT FROM 'ABERTO'
 OR y.id IS DISTINCT FROM m.session_id OR y.ano IS DISTINCT FROM t.ano_letivo
 THEN RAISE EXCEPTION 'RAA_STAGE_YEAR_LOCKED' USING ERRCODE='23514'; END IF;
 SELECT * INTO td FROM public.turma_disciplinas WHERE id=p_td AND escola_id=p_escola AND turma_id=t.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT cm0.* INTO cm FROM public.curso_matriz cm0 JOIN public.curso_curriculos cc ON cc.id=cm0.curso_curriculo_id
 WHERE cm0.id=td.curso_matriz_id AND cm0.escola_id=p_escola AND cm0.curso_id=t.curso_id
 AND cm0.classe_id=t.classe_id AND cm0.ativo AND cc.escola_id=p_escola AND cc.curso_id=t.curso_id
 AND cc.ano_letivo_id=y.id AND cc.status='published' AND (cc.classe_id IS NULL OR cc.classe_id=t.classe_id) FOR SHARE OF cm0,cc;
 IF NOT FOUND OR internal.raa_offering_assessment_type_v1(p_escola,cm.id) IS DISTINCT FROM 'estagio'
 THEN RAISE EXCEPTION 'RAA_STAGE_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO p FROM public.periodos_letivos WHERE id=p_periodo AND escola_id=p_escola AND ano_letivo_id=y.id
 AND tipo='TRIMESTRE' AND offering_id IS NULL AND numero BETWEEN 1 AND 3 AND (trava_notas_em IS NULL OR trava_notas_em>now()) FOR SHARE;
 IF NOT FOUND OR NOT (p.numero=ANY(coalesce(td.periodos_ativos,ARRAY[1,2,3])))
 OR p.data_inicio IS NULL OR p.data_fim IS NULL OR p.data_inicio>p.data_fim
 THEN RAISE EXCEPTION 'RAA_STAGE_PERIOD_INVALID' USING ERRCODE='23514'; END IF;
 -- An official 2026 period must still satisfy the actual grade/calendar guard.
 IF y.ano=2026 AND NOT EXISTS(SELECT 1 FROM public.calendario_templates ct JOIN public.calendario_template_items ci ON ci.template_id=ct.id
 WHERE ct.id=p.source_template_id AND ci.id=p.source_item_id AND ct.is_oficial AND ct.estado::text='PUBLICADO'
 AND ct.ano_base=y.ano AND ci.tipo::text='PERIODO_LETIVO' AND ci.numero=p.numero AND ci.data_inicio=p.data_inicio AND ci.data_fim=p.data_fim)
 THEN RAISE EXCEPTION 'RAA_STAGE_PERIOD_INVALID' USING ERRCODE='23514'; END IF;
 before_model:=td.avaliacao_modelo_snapshot;
 snap:=before_model;
 IF snap IS NULL OR snap->>'estado' IN ('pendente_modelo','pendente_vinculo') THEN
  snap:=internal.raa_offering_model_contract_v1(p_escola,cm.id);
 END IF;
 -- Validate the entire model before any write.
 PERFORM count(*) FROM internal.raa_stage_instruments_v1(snap);
 -- Never reinterpret a frozen model or official evidence. The only legacy
 -- exception is an unbound/pending stage with exclusively empty quarterly
 -- instruments in the current year.
 IF snap IS DISTINCT FROM before_model AND EXISTS(
  SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_escola AND a.turma_disciplina_id=td.id
 ) THEN
  IF before_model IS NOT NULL AND before_model->>'estado' NOT IN ('pendente_modelo','pendente_vinculo')
  THEN RETURN jsonb_build_object('ok',false,'code','RAA_STAGE_REVIEW_EXISTING_EVIDENCE'); END IF;
  -- Publication/evidence writers use the same turma, offering, matricula
  -- or assessment row locks. NOWAIT makes contention a safe retry.
  PERFORM 1 FROM public.matriculas x WHERE x.escola_id=p_escola AND x.turma_id=t.id
   ORDER BY x.id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.avaliacoes a WHERE a.turma_disciplina_id=td.id
   ORDER BY a.id FOR UPDATE NOWAIT;
  IF EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.turma_disciplina_id=td.id AND
    (a.escola_id IS DISTINCT FROM p_escola OR a.ano_letivo IS DISTINCT FROM y.ano
     OR a.tipo IS NULL OR a.tipo NOT IN ('MAC','NPP','NPT')))
  THEN RETURN jsonb_build_object('ok',false,'code','RAA_STAGE_REVIEW_EXISTING_EVIDENCE'); END IF;
  SELECT array_agg(a.id ORDER BY a.id),jsonb_agg(to_jsonb(a) ORDER BY a.id)
   INTO legacy_ids,legacy_rows FROM public.avaliacoes a
   WHERE a.escola_id=p_escola AND a.turma_disciplina_id=td.id;
  IF coalesce(cardinality(legacy_ids),0)=0 THEN
   RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
  -- Non-FK legacy JSON/document surfaces have no universal row-lock
  -- contract. Conservative pilot-only cutover: fail fast if any writer is
  -- active; normal preparation never takes these locks. Do not activate
  -- broadly until incremental lock/latency tests confirm the impact.
  LOCK TABLE public.virada_importacao_linhas,public.calendario_avaliacoes_auditoria,
   public._bk_20260924_notas,public.documentos_emitidos,public.historico_disciplinas,
   public.official_document_exports,public.outbox_events,public.outbox_notificacoes,
   public.communication_outbox IN SHARE MODE NOWAIT;
  IF EXISTS(SELECT 1 FROM public.notas n WHERE n.avaliacao_id=ANY(legacy_ids))
   OR EXISTS(SELECT 1 FROM public.lancamentos n WHERE n.avaliacao_id=ANY(legacy_ids))
   OR EXISTS(SELECT 1 FROM public.notas_avaliacoes n WHERE n.avaliacao_id=ANY(legacy_ids))
   OR EXISTS(SELECT 1 FROM public._bk_20260924_notas n WHERE n.avaliacao_id=ANY(legacy_ids))
   OR EXISTS(SELECT 1 FROM public.calendario_avaliacoes_auditoria n WHERE n.avaliacao_id=ANY(legacy_ids))
   OR EXISTS(SELECT 1 FROM public.calendario_avaliacoes ca WHERE ca.escola_id=p_escola AND ca.turma_disciplina_id=td.id)
   OR EXISTS(SELECT 1 FROM public.melhoria_nota_pedidos q WHERE q.escola_id=p_escola AND q.turma_disciplina_id=td.id)
   OR EXISTS(SELECT 1 FROM public.reapreciacao_pedidos q WHERE q.escola_id=p_escola AND q.turma_disciplina_id=td.id)
   OR EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.escola_id=p_escola AND er.turma_disciplina_id=td.id)
   OR EXISTS(SELECT 1 FROM public.pauta_conclusoes pc WHERE pc.escola_id=p_escola AND pc.turma_disciplina_id=td.id)
   OR EXISTS(SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_escola AND po.turma_id=t.id)
   OR EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=p_escola AND h.turma_id=t.id AND h.ano_letivo_id=y.id)
   OR EXISTS(SELECT 1 FROM public.virada_importacao_linhas v WHERE v.escola_id=p_escola AND EXISTS(
    SELECT 1 FROM unnest(legacy_ids) i WHERE strpos(coalesce(v.normalized_data::text,''),i::text)>0))
   OR EXISTS(SELECT 1 FROM public.documentos_emitidos d WHERE d.escola_id=p_escola AND EXISTS(
    SELECT 1 FROM unnest(legacy_ids) i WHERE strpos(coalesce(d.dados_snapshot::text,''),i::text)>0))
   OR EXISTS(SELECT 1 FROM public.historico_disciplinas d JOIN public.historico_anos h ON h.id=d.historico_ano_id
    WHERE h.escola_id=p_escola AND EXISTS(SELECT 1 FROM unnest(legacy_ids) i WHERE strpos(coalesce(d.notas_detalhe::text,''),i::text)>0))
   OR EXISTS(SELECT 1 FROM public.official_document_exports d WHERE d.school_id=p_escola AND EXISTS(
    SELECT 1 FROM unnest(legacy_ids) i WHERE strpos(coalesce(d.input_snapshot::text,''),i::text)>0
     OR strpos(coalesce(d.output_metadata::text,''),i::text)>0))
   OR EXISTS(SELECT 1 FROM public.outbox_events d WHERE d.escola_id=p_escola AND EXISTS(
    SELECT 1 FROM unnest(legacy_ids) i WHERE strpos(d.payload::text,i::text)>0 OR strpos(coalesce(d.dedupe_key,''),i::text)>0))
   OR EXISTS(SELECT 1 FROM public.outbox_notificacoes d WHERE d.escola_id=p_escola AND EXISTS(
    SELECT 1 FROM unnest(legacy_ids) i WHERE strpos(coalesce(d.payload::text,''),i::text)>0))
   OR EXISTS(SELECT 1 FROM public.communication_outbox d WHERE d.school_id=p_escola AND EXISTS(
    SELECT 1 FROM unnest(legacy_ids) i WHERE d.source_entity_id=i OR strpos(coalesce(d.metadata::text,''),i::text)>0))
  THEN RETURN jsonb_build_object('ok',false,'code','RAA_STAGE_REVIEW_EXISTING_EVIDENCE'); END IF;
  -- The delete guard accepts only the exact scope created by this trusted
  -- definer. A caller-created temp object cannot pass the owner check.
  -- No session GUC, disabled trigger, persistent new table or new RPC.
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c WHERE c.relnamespace=pg_my_temp_schema() AND c.relname=permit_name)
  THEN RAISE EXCEPTION 'RAA_STAGE_RECONCILIATION_SCOPE_CONFLICT' USING ERRCODE='23514'; END IF;
  CREATE TEMP TABLE pg_temp.raa_stage_reconciliation_scope(escola_id uuid NOT NULL,offering_id uuid NOT NULL,
   assessment_id uuid PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO pg_temp.raa_stage_reconciliation_scope SELECT p_escola,td.id,i FROM unnest(legacy_ids) i;
  DELETE FROM public.avaliacoes a WHERE a.escola_id=p_escola AND a.turma_disciplina_id=td.id AND a.id=ANY(legacy_ids);
  GET DIAGNOSTICS removed=ROW_COUNT;
  DROP TABLE pg_temp.raa_stage_reconciliation_scope;
  IF removed IS DISTINCT FROM cardinality(legacy_ids)
  THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
 END IF;
 IF snap IS DISTINCT FROM before_model AND (
 EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.escola_id=p_escola AND er.turma_disciplina_id=td.id)
 OR EXISTS(SELECT 1 FROM public.pauta_conclusoes pc WHERE pc.escola_id=p_escola AND pc.turma_disciplina_id=td.id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_escola AND po.turma_id=t.id)
 OR EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=p_escola AND h.turma_id=t.id AND h.ano_letivo_id=y.id)
 ) THEN
  IF removed>0 THEN RAISE EXCEPTION 'RAA_STAGE_REVIEW_EXISTING_EVIDENCE' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('ok',false,'code','RAA_STAGE_REVIEW_EXISTING_EVIDENCE');
 END IF;
 IF snap IS DISTINCT FROM before_model THEN
  UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=snap,modelo_avaliacao_id=(snap->>'modelo_id')::uuid WHERE id=td.id AND escola_id=p_escola;
 END IF;
 -- Existing same-period instruments must match the frozen model exactly.
 IF EXISTS(SELECT 1 FROM public.avaliacoes a LEFT JOIN internal.raa_stage_instruments_v1(snap) k ON k.code=a.tipo
 WHERE a.escola_id=p_escola AND a.turma_disciplina_id=td.id AND a.ano_letivo=y.ano
 AND (a.periodo_letivo_id IS DISTINCT FROM p.id OR a.trimestre IS DISTINCT FROM p.numero OR k.code IS NULL OR a.peso IS DISTINCT FROM k.peso OR a.nota_max IS DISTINCT FROM 20::numeric))
 THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM public.pauta_conclusoes pc WHERE pc.escola_id=p_escola AND pc.turma_disciplina_id=td.id)
 OR EXISTS(SELECT 1 FROM public.exame_resultados er WHERE er.escola_id=p_escola AND er.turma_disciplina_id=td.id)
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=p_escola AND po.turma_id=t.id)
 OR EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=p_escola AND h.turma_id=t.id AND h.ano_letivo_id=y.id)
 THEN RAISE EXCEPTION 'RAA_STAGE_YEAR_LOCKED' USING ERRCODE='23514'; END IF;
 INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
 SELECT p_escola,td.id,p.id,y.ano,p.numero,k.code,k.code,k.peso,20 FROM internal.raa_stage_instruments_v1(snap) k
 ON CONFLICT(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 -- ON CONFLICT is only a retry mechanism; verify the exact final set.
 IF EXISTS(SELECT 1 FROM internal.raa_stage_instruments_v1(snap) k
  WHERE NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=p_escola
   AND a.turma_disciplina_id=td.id AND a.ano_letivo=y.ano AND a.periodo_letivo_id=p.id
   AND a.trimestre=p.numero AND a.tipo=k.code AND a.peso=k.peso AND a.nota_max=20))
 THEN RAISE EXCEPTION 'RAA_STAGE_INSTRUMENT_CONFLICT' USING ERRCODE='23514'; END IF;
 IF removed>0 THEN
  SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) INTO new_rows FROM public.avaliacoes a
   WHERE a.escola_id=p_escola AND a.turma_disciplina_id=td.id AND a.ano_letivo=y.ano;
  INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
   VALUES(p_escola,actor,'RAA_STAGE_LEGACY_RECONCILED','turma_disciplinas',td.id::text,'secretaria',
    jsonb_build_object('matricula_id',m.id,'periodo_id',p.id,'ano_letivo_id',y.id,
     'modelo_anterior_id',td.modelo_avaliacao_id,'snapshot_anterior',before_model,'snapshot_novo',snap,
     'instrumentos_anteriores',legacy_rows,'instrumentos_novos',new_rows,'removidos',removed,'criados',n));
 END IF;
 RETURN jsonb_build_object('ok',true,'instrumentos_criados',n,'instrumentos_substituidos',removed,
  'modelo_id',snap->>'modelo_id','vinculo_regularizado',snap IS DISTINCT FROM before_model);
END $$;
REVOKE ALL ON FUNCTION internal.raa_prepare_stage_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Only the trusted owner writer may change a pending/unbound snapshot; the
-- writer independently checks no instruments or official evidence. Direct
-- PostgREST writers cannot use this exception.
CREATE OR REPLACE FUNCTION internal.raa_offering_snapshot_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND (NEW.escola_id,NEW.turma_id) IS DISTINCT FROM (OLD.escola_id,OLD.turma_id)
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.curso_matriz_id IS DISTINCT FROM OLD.curso_matriz_id
 AND NOT EXISTS(SELECT 1 FROM public.curso_matriz om JOIN public.curso_matriz nm ON nm.id=NEW.curso_matriz_id AND nm.escola_id=om.escola_id
 WHERE om.id=OLD.curso_matriz_id AND om.escola_id=OLD.escola_id
 AND (to_jsonb(om)-ARRAY['id','curso_curriculo_id','created_at','ordem']) IS NOT DISTINCT FROM (to_jsonb(nm)-ARRAY['id','curso_curriculo_id','created_at','ordem']))
 THEN RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NEW.avaliacao_modelo_snapshot IS DISTINCT FROM OLD.avaliacao_modelo_snapshot
 OR (OLD.avaliacao_modelo_snapshot IS NOT NULL AND NEW.modelo_avaliacao_id IS DISTINCT FROM OLD.modelo_avaliacao_id) THEN
  IF current_user NOT IN ('anon','authenticated','service_role')
   AND (OLD.avaliacao_modelo_snapshot IS NULL OR OLD.avaliacao_modelo_snapshot->>'estado' IN ('pendente_modelo','pendente_vinculo'))
   AND NEW.avaliacao_modelo_snapshot->>'tipo'='estagio' AND NEW.avaliacao_modelo_snapshot->>'estado'='resolvido'
   AND NEW.modelo_avaliacao_id::text=NEW.avaliacao_modelo_snapshot->>'modelo_id'
   AND (NEW.escola_id,NEW.turma_id,NEW.curso_matriz_id,NEW.id) IS NOT DISTINCT FROM (OLD.escola_id,OLD.turma_id,OLD.curso_matriz_id,OLD.id)
   AND NOT EXISTS(SELECT 1 FROM public.avaliacoes a WHERE a.escola_id=OLD.escola_id AND a.turma_disciplina_id=OLD.id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'RAA_OFFERING_MODEL_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
GRANT EXECUTE ON FUNCTION internal.raa_prepare_stage_v1(uuid,uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.raa_prepare_stage_v1(p_escola uuid,p_matricula uuid,p_td uuid,p_periodo uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT internal.raa_prepare_stage_v1(p_escola,p_matricula,p_td,p_periodo)
$$;
REVOKE ALL ON FUNCTION public.raa_prepare_stage_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_prepare_stage_v1(uuid,uuid,uuid,uuid) TO authenticated;
CREATE OR REPLACE FUNCTION internal.raa_professional_balcao_status_v1(p_escola uuid,p_matricula uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE review jsonb; p_count integer; s public.exame_sessoes%ROWTYPE; grade numeric;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; blocked boolean; course uuid; pap_model jsonb; items jsonb;
BEGIN
 review:=internal.raa_professional_curricular_review_v1(p_escola,p_matricula);
 SELECT t.curso_id INTO course FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
 WHERE m.id=p_matricula AND m.escola_id=p_escola AND t.session_id=m.session_id;
 pap_model:=internal.raa_professional_default_snapshot_v1(p_escola,course,'pap');
 SELECT coalesce(jsonb_agg(c.value||CASE WHEN c.value->>'tipo'='estagio' AND td.id IS NOT NULL THEN jsonb_build_object(
   'modelo_estado',CASE WHEN td.avaliacao_modelo_snapshot->>'tipo'='estagio' AND td.avaliacao_modelo_snapshot->>'estado'='resolvido'
   THEN 'resolvido' WHEN (c.value->>'avaliacoes')::integer>0 THEN 'legado_com_instrumentos' ELSE 'por_preparar' END)
   ELSE '{}'::jsonb END ORDER BY c.ord),'[]'::jsonb) INTO items
 FROM jsonb_array_elements(review->'componentes') WITH ORDINALITY c(value,ord)
 LEFT JOIN public.turma_disciplinas td ON td.id=(c.value->>'turma_disciplina_id')::uuid AND td.escola_id=p_escola;
 review:=jsonb_set(review,'{componentes}',items);
 SELECT count(*)::integer INTO p_count FROM internal.raa_pap_policy_candidates_v1(today);
 SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE
 (conrelid='public.exame_sessoes'::regclass AND conname='raa_pap_activation_gate_v1') OR
 (conrelid='public.exame_resultados'::regclass AND conname='raa_pap_result_activation_gate_v1')) INTO blocked;
 SELECT * INTO s FROM public.exame_sessoes WHERE escola_id=p_escola AND pap_matricula_id=p_matricula AND tipo='pap' AND estado='publicada';
 IF FOUND THEN
 SELECT r.nota INTO grade FROM public.exame_resultados r WHERE r.escola_id=p_escola AND r.matricula_id=p_matricula
 AND r.exame_sessao_id=s.id AND r.alvo_pap AND r.estado='validado';
 END IF;
 RETURN review || jsonb_build_object('estagio_activacao_bloqueada',EXISTS(
 SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.modelos_avaliacao'::regclass
 AND conname='raa_typed_model_default_activation_gate_v1'),'pap',jsonb_build_object(
 'estado',CASE WHEN s.id IS NOT NULL AND grade IS NOT NULL THEN 'publicada'
 WHEN review#>>'{regime,etapa_terminal}' IS DISTINCT FROM 'true' THEN 'nao_aplicavel'
 WHEN p_count<>1 THEN 'politica_indisponivel'
 WHEN pap_model IS NULL THEN 'modelo_indisponivel'
 ELSE 'aguarda_activacao' END,
 'nota',grade,'decisao',CASE WHEN grade IS NOT NULL THEN s.pap_acta->>'decisao_registada' ELSE NULL END,
 'modelo_disponivel',pap_model IS NOT NULL,
 'activacao_bloqueada',blocked));
END $$;
COMMIT;
