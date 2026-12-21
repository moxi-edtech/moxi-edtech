-- Isolated synthetic regression: table data are rebuilt in the temporary PG17 copy only.
BEGIN;
CREATE TEMP TABLE fixture (key text PRIMARY KEY,id uuid);
INSERT INTO fixture SELECT k, ('08000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
FROM unnest(ARRAY['target','peer','other','missing','hist','fil','slot1','slot2','slot3','target_v','peer_v','other_v','target_td','target_row']) WITH ORDINALITY AS f(k,i);
CREATE FUNCTION pg_temp.key(k text) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT id FROM pg_temp.fixture WHERE key=k$$;
DO $test$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; yr uuid:='a7000000-0000-4000-8000-000000000003';
 t uuid:=pg_temp.key('target'); p uuid:=pg_temp.key('peer'); o uuid:=pg_temp.key('other');
 subj uuid; prof uuid; source_t public.turmas; mat public.curso_matriz;
 pp uuid:=pg_temp.key('hist'); qq uuid:=pg_temp.key('fil');
 a uuid:=pg_temp.key('slot1'); b uuid:=pg_temp.key('slot2'); c uuid:=pg_temp.key('slot3');
 r uuid:=pg_temp.key('target_row'); v1 uuid:=pg_temp.key('target_v'); v2 uuid:=pg_temp.key('peer_v'); v3 uuid:=pg_temp.key('other_v');
 ccount int;
BEGIN
 -- Direct inserts model legacy rows, not a supported production mutation.
 SET LOCAL session_replication_role=replica;
 SELECT * INTO STRICT source_t FROM public.turmas WHERE id='a7000000-0000-4000-8000-000000000005';
 SELECT * INTO STRICT mat FROM public.curso_matriz WHERE id='a7000000-0000-4000-8000-000000000014';
 SELECT id INTO prof FROM public.professores WHERE escola_id=s LIMIT 1;
 IF prof IS NULL THEN RAISE EXCEPTION 'fixture professor missing'; END IF;
 INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES (pp,s,'Fixture History preflight'),(qq,s,'Fixture Philosophy preflight');
 INSERT INTO public.turmas SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(source_t)||jsonb_build_object('id',x.t,'nome',x.t::text,'turma_codigo',x.t::text,'turma_code',x.t::text))).* FROM unnest(ARRAY[t,p,o]) x(t);
 INSERT INTO public.curso_matriz SELECT (jsonb_populate_record(NULL::public.curso_matriz,to_jsonb(mat)||jsonb_build_object('id',pg_temp.key('target_td'),'disciplina_id',qq))).*;
 INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,professor_id) VALUES(s,t,pg_temp.key('target_td'),prof);
 INSERT INTO public.turma_disciplinas_professores(escola_id,turma_id,disciplina_id,professor_id) VALUES(s,t,qq,prof);
 INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo) VALUES
 (a,s,'matinal',1,31,'11:55','12:40',false),(b,s,'matinal',2,31,'11:55','12:40',false),(c,s,'matinal',3,31,'11:55','12:40',false);
 INSERT INTO public.horario_versoes(id,escola_id,turma_id,status) VALUES(v1,s,t,'publicada'),(v2,s,p,'publicada'),(v3,s,o,'publicada');
 INSERT INTO public.quadro_horarios(id,escola_id,turma_id,versao_id,slot_id,disciplina_id,professor_id)
 VALUES(r,s,t,v1,b,qq,NULL),(pg_temp.key('target_td'),s,p,v2,a,pp,prof),(pg_temp.key('missing'),s,o,v3,b,qq,prof);
 SET LOCAL session_replication_role=origin;
 SELECT count(*) INTO ccount FROM internal.pedagogical_joint_repair_hydration_conflicts_v1(s,yr,t,p,pp,prof,'[]');
 IF ccount<>1 THEN RAISE EXCEPTION 'expected one conflict exposed by canonical owner, got %',ccount; END IF;
 IF EXISTS (SELECT 1 FROM internal.pedagogical_joint_repair_hydration_conflicts_v1(
   s,yr,t,p,pp,prof,jsonb_build_array(jsonb_build_object('item_id',r,'turma_id',t,'destination',c)))) THEN
   RAISE EXCEPTION 'valid move away from overlap falsely blocked'; END IF;
 SET LOCAL session_replication_role=replica;
 UPDATE public.quadro_horarios SET aula_conjunta_turma_id=o WHERE id=r;
 SET LOCAL session_replication_role=origin;
 IF EXISTS (SELECT 1 FROM internal.pedagogical_joint_repair_hydration_conflicts_v1(s,yr,t,p,pp,prof,'[]')) THEN
   RAISE EXCEPTION 'valid shared lesson falsely blocked'; END IF;
 IF (SELECT professor_id FROM public.quadro_horarios WHERE id=r) IS NOT NULL THEN
   RAISE EXCEPTION 'read-only preflight wrote the official row'; END IF;
 IF has_function_privilege('authenticated','internal.pedagogical_joint_repair_hydration_conflicts_v1(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') THEN
   RAISE EXCEPTION 'private helper callable by authenticated'; END IF;
END $test$;
ROLLBACK;
SELECT 'PASS: hidden clash, free destination, valid shared class, read-only, private ACL';
