-- P0 horario: slot aposentado nao pode gerar 40001 deterministico.
-- PostgREST repete 40001 (serialization_failure) sem tecto observado:
-- 11121 falhas provadas. Falha de negocio deterministica passa a PT409
-- (HTTP 409, sem retry); 40001 fica so para transitorio real
-- (lock miss / isolamento errado: HORARIO_RETRY, TEACHER_DURATION_RETRY).
-- Predecessor-guarded: aborta se qualquer corpo instalado divergir dos
-- md5(btrim(prosrc)) lidos em producao 2026-12-21 (flush: apos #836). Nao reaplicar.
-- class_timetable_proposals: ausente em klasse-homologacao -> ignorada
-- apenas se ausente; presente com md5 divergente aborta.
-- Handlers SQL serialization_failure existentes so envolvem
-- horario_guard_row_lock (lock, mantem 40001) e convertem para PT409:
-- nenhum precisa de alteracao.
BEGIN;
SET LOCAL lock_timeout = '4s';
DO $pre$
BEGIN
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('internal.horario_current_slot_id(uuid,uuid)'))
       IS DISTINCT FROM '1e553354776f3aa67cbf978e912908c6'
     OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.quadro_horarios'::regclass
       AND tgname='trg_horario_active_slot_reference_guard' AND tgenabled='O'
       AND tgfoid='internal.horario_active_slot_reference_guard()'::regprocedure)
  THEN RAISE EXCEPTION 'horario slot stale: predecessor divergente (current_slot_id/guard trigger); reconciliar.'; END IF;
END $pre$;
CREATE FUNCTION pg_temp.horario_slot_stale_patch(p_sig text,p_md5 text[],p_pairs jsonb,p_optional boolean)
RETURNS void LANGUAGE plpgsql AS $patch$
DECLARE fn regprocedure; src text; ddl text; pair jsonb; n integer;
  keep_owner oid; keep_acl aclitem[]; keep_definer boolean;
BEGIN
  fn:=to_regprocedure(p_sig);
  IF fn IS NULL THEN
    IF p_optional THEN RAISE NOTICE 'horario slot stale: % ausente, ignorada.',p_sig; RETURN; END IF;
    RAISE EXCEPTION 'horario slot stale: % ausente; reconciliar.',p_sig;
  END IF;
  SELECT prosrc,pg_get_functiondef(oid),proowner,proacl,prosecdef
    INTO STRICT src,ddl,keep_owner,keep_acl,keep_definer FROM pg_proc WHERE oid=fn;
  IF NOT (md5(btrim(src))=ANY(p_md5)) THEN
    RAISE EXCEPTION 'horario slot stale: predecessor divergente em % (md5 %); reconciliar.',p_sig,md5(btrim(src));
  END IF;
  FOR pair IN SELECT * FROM jsonb_array_elements(p_pairs) LOOP
    n:=(length(ddl)-length(replace(ddl,pair->>0,'')))/length(pair->>0);
    IF n<>(pair->>2)::integer THEN
      RAISE EXCEPTION 'horario slot stale: ancora % em % ocorre %x, esperado %x.',left(pair->>0,60),p_sig,n,pair->>2;
    END IF;
    ddl:=replace(ddl,pair->>0,pair->>1);
  END LOOP;
  EXECUTE ddl;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid=fn AND
    (proowner<>keep_owner OR proacl IS DISTINCT FROM keep_acl OR prosecdef<>keep_definer)) THEN
    RAISE EXCEPTION 'horario slot stale: privilegios divergentes em %.',p_sig;
  END IF;
END $patch$;
-- flush: predecessor = producao apos #836 (21/12 21:02 UTC). O payload continua a ser
-- resolvido pelo bloco da #836 (substituto so com a mesma hora; hora diferente -> PT409
-- HORARIO_SYNC_SLOT_UNRESOLVED). Acrescenta-se apenas o erro factual sem sucessor.
SELECT pg_temp.horario_slot_stale_patch('internal.flush_teacher_timetable_sync()',ARRAY['b5154c618bb375ad61266d234592f4b7']::text[],$json$[["      IF v_changed>0 THEN\n", "      IF v_changed>0 THEN\n        -- Sem sucessor nenhum: erro factual antes da resolucao same-clock da #836.\n        IF EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=v_version AND internal.horario_current_slot_id(NEW.escola_id,q.slot_id) IS NULL) THEN\n          RAISE EXCEPTION 'HORARIO_SYNC_SLOT_REMOVED' USING ERRCODE='PT409', DETAIL=(SELECT jsonb_agg(jsonb_build_object('turma_id',q.turma_id,'disciplina_id',q.disciplina_id,'slot_id',q.slot_id))::text FROM public.quadro_horarios q WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=v_version AND internal.horario_current_slot_id(NEW.escola_id,q.slot_id) IS NULL);\n        END IF;\n", 1]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)',ARRAY['0e4f65fd62421c766c76323d0ded45de']::text[],$json$[["  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id", "  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) i WHERE NOT EXISTS(SELECT 1 FROM public.horario_slots s WHERE s.escola_id=p_escola_id AND s.id=nullif(i->>'slot_id','')::uuid AND s.retired_at IS NULL)) THEN\n    RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='PT409', DETAIL=(SELECT jsonb_agg(i->>'slot_id')::text FROM jsonb_array_elements(p_items) i WHERE NOT EXISTS(SELECT 1 FROM public.horario_slots s WHERE s.escola_id=p_escola_id AND s.id=nullif(i->>'slot_id','')::uuid AND s.retired_at IS NULL));\n  END IF;\n  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id", 1]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('internal.horario_active_slot_reference_guard()',ARRAY['eccdc0427fb4bb4a2e938476f496f9c8']::text[],$json$[["RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='PT409'", 1]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean,boolean)',ARRAY['66b28be39b369729334e28432d057f50']::text[],$json$[["RAISE EXCEPTION 'HORARIO_STALE: turma indisponivel' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_STALE: turma indisponivel' USING ERRCODE='PT409'", 1], ["RAISE EXCEPTION 'HORARIO_STALE: horario ja publicado' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_STALE: horario ja publicado' USING ERRCODE='PT409'", 1]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('public.horario_slots_save_revision_v1(uuid,jsonb,jsonb,boolean,boolean)',ARRAY['feeca69f49e5f4724bd3756ec93aaf2a']::text[],$json$[["RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='PT409'", 6]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('internal.horario_publish_selected_revision_v1(uuid,jsonb,jsonb,boolean,boolean,jsonb,jsonb)',ARRAY['6798e81b501917f67844b0e724173e2f']::text[],$json$[["RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='PT409'", 6], ["RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_COMBINED_STALE' USING ERRCODE='PT409'", 5]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('internal.horario_slot_revision_plan_v1(uuid,text,integer,jsonb,jsonb)',ARRAY['e898610d7f20c0ae7eb39755ef53ff4b', '5efbc1b1155d02887f1486f868c2f530']::text[],$json$[["RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'", "RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='PT409'", 1]]$json$::jsonb,false);
SELECT pg_temp.horario_slot_stale_patch('public.class_timetable_proposals(uuid,uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone)',ARRAY['1d4e3672d7e885015c5bf250c129376f']::text[],$json$[["RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='40001'", "RAISE EXCEPTION 'TIMETABLE_PROPOSAL_CONFLICT' USING ERRCODE='PT409'", 3], ["RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='40001'", "RAISE EXCEPTION 'TIMETABLE_PROPOSAL_STALE' USING ERRCODE='PT409'", 2]]$json$::jsonb,true);
DROP FUNCTION pg_temp.horario_slot_stale_patch(text,text[],jsonb,boolean);
DO $post$
DECLARE bad text;
BEGIN
  SELECT string_agg(p.proname||':'||m[1],', ') INTO bad
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace,
       regexp_matches(p.prosrc,'RAISE EXCEPTION ''([^'']*(?:STALE|CONFLICT)[^'']*)''[^;]*ERRCODE=''40001''','g') m
  WHERE (n.nspname,p.proname) IN (('internal','flush_teacher_timetable_sync'),
    ('internal','horario_active_slot_reference_guard'),('internal','horario_publish_selected_revision_v1'),
    ('internal','horario_slot_revision_plan_v1'),('public','upsert_quadro_horarios_versao_atomic'),
    ('public','horario_slots_save_revision_v1'),('public','class_timetable_proposals'));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'horario slot stale: negocio ainda 40001: %',bad; END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure)
       NOT LIKE '%horario_current_slot_id(NEW.escola_id,q.slot_id)%'
     OR (SELECT prosrc FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure)
       NOT LIKE '%HORARIO_SYNC_SLOT_REMOVED%'
     OR (SELECT prosrc FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure)
       NOT LIKE '%internal.joint_same_clock_active_slot_v1(NEW.escola_id,s.id)%HORARIO_SYNC_SLOT_UNRESOLVED%'
     OR (SELECT prosrc FROM pg_proc WHERE oid='internal.flush_teacher_timetable_sync()'::regprocedure)
       LIKE '%''slot_id'',internal.horario_current_slot_id%'
  THEN RAISE EXCEPTION 'horario slot stale: flush sem as garantias da #836 ou sem erro sem sucessor.'; END IF;
END $post$;
COMMIT;
