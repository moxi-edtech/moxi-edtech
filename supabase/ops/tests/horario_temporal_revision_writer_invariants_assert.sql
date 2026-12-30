-- Synthetic PostgreSQL 17 only; exercises the candidate's actual writer and
-- publication guards. JWT claims are fixture inputs, not a hosted GoTrue login.
BEGIN;
SELECT set_config('fixture.temporal_existing_draft', :'existing_draft',true);
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),
 set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),
 set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),
 set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
-- Test the existing unrestricted school role; scoped rejection is a separate P0.
UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='admin_escola'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',
 ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO',turno='M'
WHERE escola_id='a7000000-0000-4000-8000-000000000001'
 AND id='a7000000-0000-4000-8000-000000000005';
DO $fixture$ DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; c uuid:='a7000000-0000-4000-8000-000000000005';
 v1 uuid:='07780000-0000-4000-8000-000000000001'; v2 uuid:='07780000-0000-4000-8000-000000000002'; v3 uuid:='07780000-0000-4000-8000-000000000003';
 t uuid:='07780000-0000-4000-8000-000000000004'; subj uuid:='a7000000-0000-4000-8000-000000000013';
BEGIN
 -- The installed test guards apply to all versions. Use the existing
 -- publisher to seed an official version and then genuinely archive it.
 INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
 VALUES(t,s,'matinal',5,'08:00','08:45',false,1);
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v1,s,c,'draft');
 INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id) VALUES(s,c,subj,t,v1);
 PERFORM public.publish_horario_versao(s,c,v1);
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v2,s,c,'draft');
 INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id) VALUES(s,c,subj,t,v2);
 PERFORM public.publish_horario_versao(s,c,v2);
 IF current_setting('fixture.temporal_existing_draft')::boolean THEN
  INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v3,s,c,'draft');
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,slot_id,versao_id) VALUES(s,c,subj,t,v3);
 END IF;
END $fixture$;
CREATE TEMP TABLE history_778 ON COMMIT DROP AS
SELECT v.id, to_jsonb(v) AS version, to_jsonb(q) AS lesson,
       to_jsonb(h)-'retired_at' AS temporal
FROM public.horario_versoes v
JOIN public.quadro_horarios q ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
JOIN public.horario_slots h ON (h.id,h.escola_id)=(q.slot_id,q.escola_id)
WHERE v.id IN ('07780000-0000-4000-8000-000000000001','07780000-0000-4000-8000-000000000002');
CREATE TEMP TABLE draft_778 ON COMMIT DROP AS
SELECT id,to_jsonb(q)-'slot_id' AS lesson FROM public.quadro_horarios q
WHERE versao_id=CASE WHEN current_setting('fixture.temporal_existing_draft')::boolean
 THEN '07780000-0000-4000-8000-000000000003'::uuid ELSE '07780000-0000-4000-8000-000000000002'::uuid END;
DO $prepare$
BEGIN
 IF (SELECT count(*) FROM history_778)<>2
    OR (SELECT count(*) FROM history_778 WHERE version->>'status'='publicada')<>1
    OR (SELECT count(*) FROM history_778 WHERE version->>'status'='arquivada')<>1
    OR (SELECT count(*) FROM draft_778)<>1
 THEN RAISE EXCEPTION 'TEMPORAL_P0_INVALID_FIXTURE'; END IF;
END $prepare$;
SET LOCAL ROLE authenticated;
DO $write$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 original uuid:='07780000-0000-4000-8000-000000000004';
 previous jsonb; desired jsonb; receipt jsonb;
BEGIN
 SELECT jsonb_build_array(to_jsonb(h)) INTO STRICT previous FROM public.horario_slots h
 WHERE h.escola_id=s AND h.id=original;
 desired:=jsonb_build_array(previous->0||jsonb_build_object('inicio','08:10','fim','08:55'));
 receipt:=public.horario_slots_save_revision_v1(s,desired,previous,false,true);
 IF (receipt->'slot_id_map'->>original::text)::uuid IS NULL
  OR (receipt->'slot_id_map'->>original::text)::uuid=original
  OR jsonb_array_length(receipt->'items')<>1
  OR receipt->'affected_turmas'<> '["a7000000-0000-4000-8000-000000000005"]'::jsonb
 THEN RAISE EXCEPTION 'TEMPORAL_P0_INVALID_RECEIPT %',receipt; END IF;
 PERFORM set_config('fixture.temporal_new_slot',receipt->'slot_id_map'->>original::text,true);
END $write$;
RESET ROLE;
-- Fire deferred integrity checks before asserting persistent state.
SET CONSTRAINTS ALL IMMEDIATE;
DO $readback$ DECLARE
 original uuid:='07780000-0000-4000-8000-000000000004';
 replacement uuid:=current_setting('fixture.temporal_new_slot')::uuid;
 c uuid:='a7000000-0000-4000-8000-000000000005';
 s uuid:='a7000000-0000-4000-8000-000000000001';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.horario_slots WHERE id=replacement AND retired_at IS NULL
   AND predecessor_id=original AND inicio='08:10'::time AND fim='08:55'::time AND ordem=1)
   OR NOT EXISTS(SELECT 1 FROM public.horario_slots WHERE id=original AND retired_at IS NOT NULL
   AND inicio='08:00'::time AND fim='08:45'::time)
 THEN RAISE EXCEPTION 'TEMPORAL_P0_SLOT_NOT_SAVED'; END IF;
 IF (SELECT count(*) FROM public.horario_versoes WHERE turma_id=c AND escola_id=s AND status='draft')<>1
 THEN RAISE EXCEPTION 'TEMPORAL_P0_DRAFT_COUNT_CHANGED'; END IF;
 IF current_setting('fixture.temporal_existing_draft')::boolean THEN
  IF NOT EXISTS(SELECT 1 FROM draft_778 d JOIN public.quadro_horarios q USING(id)
      WHERE q.slot_id=replacement AND to_jsonb(q)-'slot_id'=d.lesson)
  THEN RAISE EXCEPTION 'TEMPORAL_P0_DRAFT_REMAP_LOST'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM draft_778 d JOIN public.horario_versoes v
      ON v.escola_id=s AND v.turma_id=c AND v.status='draft'
     JOIN public.quadro_horarios q ON (q.escola_id,q.turma_id,q.versao_id)=(v.escola_id,v.turma_id,v.id)
     WHERE q.slot_id=replacement AND (to_jsonb(q)-'slot_id'-'id'-'versao_id')=(d.lesson-'id'-'versao_id'))
  THEN RAISE EXCEPTION 'TEMPORAL_P0_PROTECTED_OFFICIAL_NOT_CLONED'; END IF;
 END IF;
 IF EXISTS(
  SELECT 1 FROM history_778 b LEFT JOIN public.horario_versoes v ON v.id=b.id
  LEFT JOIN public.quadro_horarios q ON q.versao_id=b.id AND q.id=(b.lesson->>'id')::uuid
  LEFT JOIN public.horario_slots h ON h.id=q.slot_id
  WHERE (to_jsonb(v),to_jsonb(q),to_jsonb(h)-'retired_at')
    IS DISTINCT FROM (b.version,b.lesson,b.temporal)
 ) THEN RAISE EXCEPTION 'TEMPORAL_P0_HISTORY_CHANGED'; END IF;
END $readback$;
ROLLBACK;
SELECT 'PASS temporal revision P0: authenticated writer, saved lineage, '
 || CASE WHEN :'existing_draft'::boolean THEN 'exact draft remap' ELSE 'official cloned to new draft' END
 || ', official and archived snapshots preserved';
