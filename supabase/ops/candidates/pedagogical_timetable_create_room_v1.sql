-- Forward-only scoped room creation. The existing class metadata writer assigns the room.
BEGIN;
CREATE OR REPLACE FUNCTION public.pedagogical_timetable_create_room_v1(p_school uuid,p_turma uuid,p_year uuid,p_nome text,p_capacidade integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $room$
DECLARE v_name text:=btrim(p_nome); v_room public.salas%ROWTYPE; v_count integer;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(klasse_private.pedagogical_class_edit_allowed(p_school,p_turma,p_year),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'ROOM_CREATE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 2 AND 120 OR (p_capacidade IS NOT NULL AND p_capacidade NOT BETWEEN 1 AND 1000)
 THEN RAISE EXCEPTION 'ROOM_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse:room-create:'||p_school::text||':'||lower(v_name),0));
 SELECT count(*) INTO v_count FROM public.salas WHERE escola_id=p_school AND lower(btrim(nome))=lower(v_name);
 IF v_count>1 THEN RAISE EXCEPTION 'ROOM_AMBIGUOUS' USING ERRCODE='PT409'; END IF;
 IF v_count=1 THEN
   SELECT * INTO STRICT v_room FROM public.salas WHERE escola_id=p_school AND lower(btrim(nome))=lower(v_name);
 ELSE
   INSERT INTO public.salas(id,escola_id,nome,tipo,capacidade) VALUES(gen_random_uuid(),p_school,v_name,'sala',p_capacidade) RETURNING * INTO v_room;
   INSERT INTO public.audit_logs(escola_id,user_id,actor_id,portal,acao,tabela,registro_id,details)
   VALUES(p_school,auth.uid(),auth.uid(),'pedagogico','ROOM_CREATED','salas',v_room.id::text,jsonb_build_object('turma_id',p_turma,'ano_letivo_id',p_year));
 END IF;
 RETURN jsonb_build_object('id',v_room.id,'nome',v_room.nome,'capacidade',v_room.capacidade);
END;
$room$;
REVOKE ALL ON FUNCTION public.pedagogical_timetable_create_room_v1(uuid,uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pedagogical_timetable_create_room_v1(uuid,uuid,uuid,text,integer) TO authenticated;
COMMIT;
