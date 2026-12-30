-- Disposable PG17 role fixture; real timetable guards/reorder are installed by preceding workflow steps.
CREATE SCHEMA cc_security;
CREATE TABLE public.escola_polos(escola_id uuid,ativo bool);
CREATE FUNCTION cc_security.is_enforced(uuid) RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.polo',true)='on' $$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS bool LANGUAGE sql STABLE AS $$ SELECT current_setting('fixture.live',true)='on' $$;
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('user_id',auth.uid(),'school_id',p_school,'membership_role',role,
  'capabilities',CASE WHEN current_setting('fixture.manage',true)='on' THEN '["schedules.manage"]'::jsonb ELSE '[]'::jsonb END)
 FROM public.profiles WHERE user_id=auth.uid() AND escola_id=p_school
$$;
\ir ../candidates/pedagogical_timetable_slots_manage_v1.sql
BEGIN;
CREATE POLICY fixture_dp_slot_insert ON public.horario_slots AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK(auth.uid()<>public.fixture_id(103));
CREATE POLICY fixture_dp_slot_update ON public.horario_slots AS RESTRICTIVE FOR UPDATE TO authenticated
USING(auth.uid()<>public.fixture_id(103)) WITH CHECK(auth.uid()<>public.fixture_id(103));
INSERT INTO public.profiles VALUES(fixture_id(103),'diretor_pedagogico',fixture_id(1),NULL),(fixture_id(104),'admin_financeiro',fixture_id(1),NULL);
SELECT set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.sub',fixture_id(103)::text,true),
 set_config('fixture.live','on',true),set_config('fixture.manage','on',true),set_config('fixture.polo','off',true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE s uuid:=fixture_id(1); prev jsonb; plan jsonb; n int; setup jsonb;
BEGIN
 IF NOT public.pedagogical_timetable_slots_can_manage_v1(s) THEN RAISE EXCEPTION 'DP capability not resolved'; END IF;
 setup:=jsonb_build_array(
 jsonb_build_object('escola_id',s,'ordem',1,'inicio','08:00','fim','08:45','dia_semana',6,'turno_id','matinal','is_intervalo',false),
 jsonb_build_object('escola_id',s,'ordem',2,'inicio','08:45','fim','09:05','dia_semana',6,'turno_id','matinal','is_intervalo',true),
 jsonb_build_object('escola_id',s,'ordem',3,'inicio','09:05','fim','09:50','dia_semana',6,'turno_id','matinal','is_intervalo',false));
 BEGIN
  INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
   VALUES(fixture_id(211),s,'matinal',6,'08:00','08:45',false,1);
  RAISE EXCEPTION 'direct DP write allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 SELECT jsonb_agg(to_jsonb(q) ORDER BY q.ordem) INTO prev FROM public.pedagogical_timetable_slots_save_v1(s,setup,true) q;
 IF jsonb_array_length(prev)<>3 THEN RAISE EXCEPTION 'scoped DP insert failed'; END IF;
 SELECT jsonb_agg(CASE (i->>'ordem')::int WHEN 1 THEN i||'{"ordem":2,"inicio":"08:20","fim":"09:05"}'
   WHEN 2 THEN i||'{"ordem":1,"inicio":"08:00","fim":"08:20"}' ELSE i END)
 INTO plan FROM jsonb_array_elements(prev) i;
 SELECT count(*) INTO n FROM public.pedagogical_timetable_slots_save_v1(s,plan,false,prev);
 IF n<>3 OR NOT EXISTS(SELECT 1 FROM public.horario_slots WHERE id=(prev->1->>'id')::uuid AND ordem=1 AND inicio='08:00'::time)
   THEN RAISE EXCEPTION 'scoped reorder missing'; END IF;
 BEGIN
  PERFORM public.pedagogical_timetable_slots_save_v1(s,setup,true);
  RAISE EXCEPTION 'occupied day overwritten';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN
  PERFORM public.pedagogical_timetable_slots_save_v1(s,jsonb_build_array(jsonb_build_object('id',fixture_id(75),'escola_id',s,'ordem',1,'inicio','13:00','fim','13:45','dia_semana',1,'turno_id','tarde')));
  RAISE EXCEPTION 'other-school slot accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.pedagogical_timetable_slots_save_v1(s,jsonb_build_array(jsonb_build_object('id',fixture_id(70),'escola_id',s,'ordem',9,'inicio','13:01','fim','13:46','dia_semana',1,'turno_id','tarde')));
  RAISE EXCEPTION 'historical slot moved';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE 'HORARIO_SLOT_REFERENCED:%' THEN RAISE; END IF; END;
 PERFORM set_config('fixture.polo','on',true);
 IF public.pedagogical_timetable_slots_can_manage_v1(s) THEN RAISE EXCEPTION 'polo-scoped DP allowed school-wide'; END IF;
 PERFORM set_config('fixture.polo','off',true);
 PERFORM set_config('fixture.manage','off',true);
 IF public.pedagogical_timetable_slots_can_manage_v1(s) THEN RAISE EXCEPTION 'missing capability accepted'; END IF;
 PERFORM set_config('fixture.manage','on',true);
 PERFORM set_config('fixture.live','off',true);
 IF public.pedagogical_timetable_slots_can_manage_v1(s) THEN RAISE EXCEPTION 'revoked session accepted'; END IF;
 PERFORM set_config('fixture.live','on',true);
 PERFORM set_config('request.jwt.claim.sub',fixture_id(104)::text,true);
 IF public.pedagogical_timetable_slots_can_manage_v1(s) THEN RAISE EXCEPTION 'finance received new capability'; END IF;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS pedagogical slot setup: role, tenant, polo, session, insert, reorder, official protection';
