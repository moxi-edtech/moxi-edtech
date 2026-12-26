\set ON_ERROR_STOP on
BEGIN;
-- Synthetic actors and contract only in disposable PG17. The exact scoped
-- production-shaped context/reader and grade batch/save writer are exercised.
CREATE OR REPLACE FUNCTION public.resolve_regime_academico(p_turma_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $fixture$
 SELECT CASE WHEN current_setting('fixture.regime',true) IS NULL THEN '{"escala":"quantitativa_secundario"}'::jsonb
 ELSE current_setting('fixture.regime')::jsonb END WHERE p_turma_id=public.fid(3)
$fixture$;
CREATE OR REPLACE FUNCTION public.normalize_search_text(VARIADIC parts text[]) RETURNS text LANGUAGE sql IMMUTABLE
AS $$SELECT lower(btrim(array_to_string(parts,' ')))$$;
INSERT INTO public.escola_users VALUES(fid(1),fid(90),'diretor','k12'),(fid(1),fid(91),'admin_financeiro','k12');
CREATE OR REPLACE FUNCTION klasse_private.has_academic_capability(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $fixture$
 SELECT $1=public.current_tenant_escola_id() AND $2='grades.write' AND current_setting('fixture.cap',true)='yes'
 AND EXISTS (SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=$1 AND eu.user_id=public.safe_auth_uid() AND eu.papel='diretor_pedagogico' AND eu.tenant_type='k12')
$fixture$;
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(fid(5),fid(1),'Comunicação Social'),(fid(105),fid(1),'Projecto técnico') ON CONFLICT(id) DO NOTHING;
INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,curso_id,classe_id,curso_curriculo_id) VALUES(fid(104),fid(1),fid(105),fid(11),fid(12),fid(13));
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,periodos_ativos,avaliacao_modelo_snapshot) VALUES(fid(106),fid(1),fid(3),fid(104),ARRAY[1,2,3],'{"version":1,"tipo":"trimestral","estado":"configuracao_legada"}');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(9),'escola_id',fid(1))::text,true),set_config('fixture.live','yes',true),set_config('fixture.cap','yes',true),set_config('fixture.eligible','yes',true);
DO $test$
DECLARE model jsonb:='{"tipo":"trimestral","estado":"resolvido","origem":"curso","regras":{},"formula":{"tipo":"aritmetica_simples","mt_formula":["MAC","NPP","NPT"]},"version":1,"modelo_id":"ebf142ab-f7aa-4d60-a3d7-5dc570a80e2b","componentes":[{"code":"MAC","peso":1,"ativo":true},{"code":"NPP","peso":1,"ativo":true},{"code":"NPT","peso":1,"ativo":true}]}';
 regime jsonb:=jsonb_build_object('escala','quantitativa_secundario','subsistema','tecnico_profissional','codigo_regime','tecnico_medio_12','curriculum_key','tec_comunicacao_social','modalidade_tecnica','formacao_media_tecnica_regular','politica_academica','pendente_homologacao_tecnica','politica_exames','pendente_homologacao_tecnica','formula_mfd',jsonb_build_object('tipo','politica_tecnica_pendente'),'curso_curriculo_id',fid(13));
 ctx jsonb; result jsonb; notes jsonb; invalid jsonb; i int:=0; code text; val int;
 scope jsonb:=jsonb_build_object('year',fid(2),'turma',fid(3),'subject',fid(5),'offering',fid(6),'term',1,'offset',0);
BEGIN
 PERFORM set_config('fixture.regime',regime::text,true);
 UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=model WHERE id=fid(6);
 IF klasse_private.pedagogical_grade_grid_block_reason_v1(regime)<>'technical_grid_unavailable' OR NOT klasse_private.pedagogical_technical_quarter_snapshot_v1(regime,model,fid(13))
 THEN RAISE EXCEPTION 'TECHNICAL_QUARTER_CONTRACT_OR_FINAL_GATE_CHANGED'; END IF;
 ctx:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_subjects',jsonb_build_object('year',fid(2),'turma',fid(3)));
 IF jsonb_array_length(ctx->'items')<>2 OR jsonb_array_length(ctx->'periodos')<>3 OR ctx ? 'entry_unavailable'
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ctx->'items') e WHERE e->>'id'=fid(6)::text AND e->'meta'->>'entry_unavailable' IS NULL)
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ctx->'items') e WHERE e->>'id'=fid(106)::text AND e->'meta'->>'entry_unavailable'='technical_quarter_snapshot_unsupported')
 THEN RAISE EXCEPTION 'TECHNICAL_SUBJECT_PICKER_WRONG %',ctx; END IF;
 ctx:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope);
 IF ctx->'meta'->'componentes_ativos' IS DISTINCT FROM '["MAC","NPP","NPT"]'::jsonb OR ctx->'meta'->'peso_por_tipo' IS DISTINCT FROM '{"MAC":1,"NPP":1,"NPT":1}'::jsonb
 OR ctx->'meta'->>'nota_maxima' IS DISTINCT FROM '20' OR ctx->'meta'->>'read_only' IS DISTINCT FROM 'false' OR jsonb_array_length(ctx->'items')<>1
 THEN RAISE EXCEPTION 'TECHNICAL_ROSTER_METADATA %',ctx; END IF;
 FOR code,val IN SELECT * FROM (VALUES('MAC',0),('NPP',10),('NPT',20)) x LOOP
  notes:=jsonb_build_array(jsonb_build_object('aluno_id',fid(7),'matricula_id',fid(8),'valor',val,'expected',NULL));
  result:=public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,code,notes,'tech-'||code);
  IF result->>'ok' IS DISTINCT FROM 'true' OR public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,code,notes,'tech-'||code) IS DISTINCT FROM result
  THEN RAISE EXCEPTION 'TECHNICAL_DP_WRITE_OR_REPLAY %',result; END IF;
 END LOOP;
 ctx:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope);
 IF ctx#>'{items,0,mac}' IS DISTINCT FROM '0'::jsonb OR ctx#>'{items,0,npp}' IS DISTINCT FROM '10'::jsonb OR ctx#>'{items,0,npt}' IS DISTINCT FROM '20'::jsonb
 OR (SELECT count(*) FROM public.notas)<>3 THEN RAISE EXCEPTION 'TECHNICAL_DP_READBACK %',ctx; END IF;
 BEGIN PERFORM public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,'NPT',notes,'tech-stale'); RAISE EXCEPTION 'STALE_ACCEPTED'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN PERFORM public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,'PAP',notes,'tech-pap'); RAISE EXCEPTION 'PAP_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM klasse_private.pedagogical_grade_entry_context(fid(1),fid(2),fid(3),fid(105),fid(106),1,true); RAISE EXCEPTION 'UNSUPPORTED_OFFERING_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 -- Every mutated formula/component/regime fails closed, including partial,
 -- duplicated, unequal weights, inactive, legacy and qualitative models.
 FOR invalid IN SELECT * FROM (VALUES
 (model||'{"estado":"configuracao_legada"}'::jsonb),(model||'{"version":"1"}'::jsonb),
 (model||'{"tipo":"modular"}'::jsonb),(model||'{"regras":{"raa_profile":"exam_class"}}'::jsonb),
 (jsonb_set(model,'{formula,mt_formula}','["MAC","NPT"]')),
 (jsonb_set(model,'{componentes,1,peso}','2')),(jsonb_set(model,'{componentes,2,ativo}','false')),
 (jsonb_set(model,'{componentes,2,code}','"NPP"')),(model||'{"componentes":{}}'::jsonb)
 ) x LOOP
  UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=invalid WHERE id=fid(6);
  BEGIN PERFORM klasse_private.pedagogical_grade_entry_context(fid(1),fid(2),fid(3),fid(5),fid(6),1,true); RAISE EXCEPTION 'INVALID_MODEL_ACCEPTED %',invalid; EXCEPTION WHEN check_violation THEN NULL; END;
 END LOOP;
 ctx:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_subjects',jsonb_build_object('year',fid(2),'turma',fid(3)));
 IF ctx->>'entry_unavailable' IS DISTINCT FROM 'technical_quarter_snapshot_unsupported' THEN RAISE EXCEPTION 'UNAVAILABLE_MODEL_FALSE_SUCCESS %',ctx; END IF;
 UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=model WHERE id=fid(6);
 PERFORM set_config('fixture.regime',(regime||'{"codigo_regime":"tecnico_regime_por_confirmar"}')::text,true);
 ctx:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_subjects',jsonb_build_object('year',fid(2),'turma',fid(3)));
 IF ctx->>'entry_unavailable' IS DISTINCT FROM 'technical_curriculum_unresolved' THEN RAISE EXCEPTION 'UNRESOLVED_TECHNICAL_ACCEPTED %',ctx; END IF;
 PERFORM set_config('fixture.regime',(regime||'{"escala":"qualitativa"}')::text,true);
 BEGIN PERFORM klasse_private.pedagogical_grade_entry_context(fid(1),fid(2),fid(3),fid(5),fid(6),1,true); RAISE EXCEPTION 'QUALITATIVE_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM set_config('fixture.regime',regime::text,true);
 UPDATE public.periodos_letivos SET trava_notas_em=now() WHERE numero=1;
 BEGIN PERFORM public.klasse_professor_grade_save_v1(fid(1),fid(2),fid(3),fid(5),fid(6),1,'MAC',notes,'tech-closed'); RAISE EXCEPTION 'LOCKED_TERM_ACCEPTED'; EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE public.periodos_letivos SET trava_notas_em=NULL WHERE numero=1;
 PERFORM set_config('fixture.live','no',true);
 BEGIN PERFORM klasse_private.pedagogical_grade_entry_context(fid(1),fid(2),fid(3),fid(5),fid(6),1,true); RAISE EXCEPTION 'REVOKED_SESSION_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.live','yes',true);
 BEGIN PERFORM klasse_private.pedagogical_grade_entry_context(fid(100),fid(2),fid(3),fid(5),fid(6),1,false); RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- DG retains its existing staff writer, not the DP-only capability helper.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',fid(90),'escola_id',fid(1))::text,true);
 IF klasse_private.has_academic_capability(fid(1),'grades.write') THEN RAISE EXCEPTION 'DP_CAPABILITY_WIDENED'; END IF;
 result:=public.lancar_notas_batch(fid(1),fid(3),fid(5),fid(6),2,'MAC',jsonb_build_array(jsonb_build_object('aluno_id',fid(7),'valor',20)),false);
 IF NOT EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.trimestre=2 AND a.tipo='MAC' AND n.valor=20) THEN RAISE EXCEPTION 'DIRECTOR_EXISTING_WRITE_FAILED %',result; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',fid(91),'escola_id',fid(1))::text,true);
 result:=public.lancar_notas_batch(fid(1),fid(3),fid(5),fid(6),2,'NPT',jsonb_build_array(jsonb_build_object('aluno_id',fid(7),'valor',0)),false);
 IF NOT EXISTS(SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id WHERE a.trimestre=2 AND a.tipo='NPT' AND n.valor=0) THEN RAISE EXCEPTION 'LEGACY_DG_EXISTING_WRITE_FAILED %',result; END IF;
 IF (SELECT count(*) FROM public.notas)<>5 THEN RAISE EXCEPTION 'UNEXPECTED_NOTES_CHANGED'; END IF;
 RAISE NOTICE 'PASS: scoped DP MAC/NPP/NPT 0/10/20, DG legacy writes 20/0, replay stable, unsupported/qualitative/closed/cross-tenant denied; final technical gate unchanged';
END $test$;
ROLLBACK;
