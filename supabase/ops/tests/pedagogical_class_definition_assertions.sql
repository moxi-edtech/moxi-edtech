SELECT set_config('test.actor','10000000-0000-4000-8000-000000000001',false),set_config('test.sid','11000000-0000-4000-8000-000000000001',false),set_config('test.school','00000000-0000-4000-8000-000000000001',false);
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; c uuid:='30000000-0000-4000-8000-000000000001'; row13 jsonb:='{"id":null,"nome":"13ª Classe","turno":"M","expected_nome":null,"expected_turno":null}'; j jsonb; id13 uuid; n integer; BEGIN
 IF pg_has_role(current_user,'klasse_curriculum_writer','MEMBER') THEN RAISE EXCEPTION 'writer membership exposed'; END IF;
 BEGIN INSERT INTO public.classes(escola_id,curso_id,nome,numero,ordem,turno) VALUES(s,c,'13ª Classe',13,13,'M'); RAISE EXCEPTION 'direct insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.classes SET turno='T' WHERE id='40000000-0000-4000-8000-000000000001'; RAISE EXCEPTION 'direct update allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 DELETE FROM public.classes WHERE id='40000000-0000-4000-8000-000000000001'; GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'direct delete allowed'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1('00000000-0000-4000-8000-000000000002',c,jsonb_build_array(row13)); RAISE EXCEPTION 'foreign school allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(jsonb_build_object('id','40000000-0000-4000-8000-000000000004','nome','12ª Classe','turno','N','expected_nome','12ª Classe','expected_turno','M'))); RAISE EXCEPTION 'inactive year allowed'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1(s,'30000000-0000-4000-8000-000000000002',jsonb_build_array(row13)); RAISE EXCEPTION 'foreign course allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(row13,jsonb_set(row13,'{nome}','"9ª Classe"'))); RAISE EXCEPTION 'invalid grade allowed'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.classes WHERE escola_id=s AND numero=13) THEN RAISE EXCEPTION 'batch not atomic'; END IF;
 j:=public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(row13));
 id13:=(j->'data'->0->>'id')::uuid;
 IF j->>'ok' IS DISTINCT FROM 'true' OR id13 IS NULL THEN RAISE EXCEPTION 'create failed %',j; END IF;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(row13)); RAISE EXCEPTION 'duplicate allowed'; EXCEPTION WHEN unique_violation THEN NULL; END;
 j:=public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(jsonb_build_object('id',id13,'nome','13ª Classe','turno','T','expected_nome','13ª Classe','expected_turno','M')));
 IF j->'data'->0->>'turno' IS DISTINCT FROM 'T' THEN RAISE EXCEPTION 'edit failed'; END IF;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(jsonb_build_object('id',id13,'nome','13ª Classe','turno','N','expected_nome','13ª Classe','expected_turno','M'))); RAISE EXCEPTION 'stale accepted'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.audit_logs WHERE action IN ('CLASS_DEFINITION_CREATED','CLASS_DEFINITION_UPDATED'))<>2 THEN RAISE EXCEPTION 'audit mismatch'; END IF;
END $$;
INSERT INTO public.candidaturas SELECT id FROM public.classes WHERE numero=13 AND escola_id='00000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; c uuid:='30000000-0000-4000-8000-000000000001'; i uuid; BEGIN
 SELECT id INTO i FROM public.classes WHERE escola_id=s AND numero=13;
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1(s,c,jsonb_build_array(jsonb_build_object('id',i,'nome','13ª Classe','turno','N','expected_nome','13ª Classe','expected_turno','T'))); RAISE EXCEPTION 'referenced class allowed'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
END $$;
RESET ROLE;
DELETE FROM public.escola_user_polos WHERE user_id='10000000-0000-4000-8000-000000000001' AND polo_id='50000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1('00000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','[]'); RAISE EXCEPTION 'partial polo allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
INSERT INTO public.escola_user_polos VALUES ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000002');
DELETE FROM auth.sessions WHERE id='11000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $$ BEGIN
 BEGIN PERFORM public.klasse_pedagogical_class_definitions_save_v1('00000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','[]'); RAISE EXCEPTION 'revoked actor allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PASS: approved c667 writer, direct DML denied, atomic rollback, class creation, edit, stale revision, referenced class, polo and revocation';

-- Restore synthetic session for the two-connection class-definition CAS test.
INSERT INTO auth.sessions VALUES ('11000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
