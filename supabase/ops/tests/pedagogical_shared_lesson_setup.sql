-- Preparação comum aos asserts de aula conjunta. Corre dentro da transacção
-- de quem a inclui, que termina em ROLLBACK. Só dados sintéticos, PG17 descartável.
INSERT INTO auth.users(id) VALUES('a7000000-0000-4000-8000-000000000022') ON CONFLICT DO NOTHING;
INSERT INTO auth.sessions(id,user_id,not_after) VALUES('a7000000-0000-4000-8000-000000000099','a7000000-0000-4000-8000-000000000022',now()+interval '1 hour');
SELECT set_config('request.jwt.claim.role','authenticated',true),
 set_config('request.jwt.claims','{"role":"authenticated","sub":"a7000000-0000-4000-8000-000000000022","session_id":"a7000000-0000-4000-8000-000000000099"}',true);
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true),set_config('fixture.role','admin_escola',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000022',true);
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
UPDATE cc_security.enforced_schools SET enabled=false WHERE escola_id='a7000000-0000-4000-8000-000000000001';
UPDATE public.escola_users SET papel='admin_escola' WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022';
INSERT INTO public.escola_user_polos SELECT escola_id,'a7000000-0000-4000-8000-000000000022'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000096') ON CONFLICT DO NOTHING;
UPDATE public.turmas SET ano_letivo_id='a7000000-0000-4000-8000-000000000003',session_id='a7000000-0000-4000-8000-000000000003',ano_letivo=(SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),status_validacao='ativo',status_fecho='ABERTO'
WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND id IN ('a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000096');
INSERT INTO public.profiles(user_id,role) VALUES('a7000000-0000-4000-8000-000000000080','professor'),('a7000000-0000-4000-8000-000000000116','professor');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','professor'),('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000116','professor');
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('a7000000-0000-4000-8000-000000000090','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080','Shared fixture',20,ARRAY['Manhã']),('a7000000-0000-4000-8000-000000000117','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000116','Shared fixture 2',20,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('a7000000-0000-4000-8000-000000000100','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000080'),('a7000000-0000-4000-8000-000000000118','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000116');
INSERT INTO public.salas(id,escola_id,nome,tipo,capacidade)
 VALUES('a7000000-0000-4000-8000-000000000091','a7000000-0000-4000-8000-000000000001','Shared room','normal',80),
       ('a7000000-0000-4000-8000-000000000114','a7000000-0000-4000-8000-000000000001','Shared room 2','normal',80);
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
 VALUES('a7000000-0000-4000-8000-000000000092','a7000000-0000-4000-8000-000000000001','matinal',4,'08:00','08:45',false,1);
-- Move/busy destinations: same shift and clock time as the anchor slot on
-- two other weekdays, reusing the template slot when one already exists.
DO $slots$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 anchor public.horario_slots%ROWTYPE; chosen uuid; spec record;
BEGIN
 SELECT * INTO STRICT anchor FROM public.horario_slots
  WHERE id='a7000000-0000-4000-8000-000000000030' AND escola_id=s;
 FOR spec IN SELECT * FROM (VALUES
   ('fixture.move_slot','a7000000-0000-4000-8000-000000000115'::uuid,1+(anchor.dia_semana%5),98),
   ('fixture.busy_slot','a7000000-0000-4000-8000-000000000119'::uuid,1+((anchor.dia_semana+1)%5),99)
 ) AS t(setting,new_id,dia,ordem)
 LOOP
   SELECT id INTO chosen FROM public.horario_slots
    WHERE escola_id=s AND turno_id=anchor.turno_id AND dia_semana=spec.dia
      AND inicio=anchor.inicio AND fim=anchor.fim
      AND retired_at IS NULL AND NOT coalesce(is_intervalo,false)
    ORDER BY id LIMIT 1;
   IF chosen IS NULL THEN
     INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem)
     VALUES(spec.new_id,s,anchor.turno_id,spec.dia,anchor.inicio,anchor.fim,false,spec.ordem);
     chosen:=spec.new_id;
   END IF;
   PERFORM set_config(spec.setting,chosen::text,true);
 END LOOP;
END $slots$;
-- Independent published offerings in second and third synthetic courses;
-- the subject is still canonical.
DO $cross$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001';
 original_matrix uuid:='a7000000-0000-4000-8000-000000000014';
 src public.curso_matriz%ROWTYPE; spec record; new_class uuid;
BEGIN
 SELECT * INTO STRICT src FROM public.curso_matriz WHERE id=original_matrix AND escola_id=s;
 FOR spec IN SELECT * FROM (VALUES
   ('a7000000-0000-4000-8000-000000000093'::uuid,'a7000000-0000-4000-8000-000000000094'::uuid,
    'a7000000-0000-4000-8000-000000000095'::uuid,'a7000000-0000-4000-8000-000000000096'::uuid,
    'Synthetic Humanities','SYNH','Synthetic Humanities A','SYNH-A'),
   ('a7000000-0000-4000-8000-000000000110'::uuid,'a7000000-0000-4000-8000-000000000111'::uuid,
    'a7000000-0000-4000-8000-000000000112'::uuid,'a7000000-0000-4000-8000-000000000113'::uuid,
    'Synthetic Sciences','SYNS','Synthetic Sciences A','SYNS-A')
 ) AS t(course,curriculum,matrix,turma,nome,codigo,turma_nome,turma_codigo)
 LOOP
   INSERT INTO public.cursos SELECT (jsonb_populate_record(NULL::public.cursos,to_jsonb(c)||jsonb_build_object('id',spec.course,'nome',spec.nome,'codigo',spec.codigo,'course_code',spec.codigo))).* FROM public.cursos c WHERE c.id=src.curso_id AND c.escola_id=s;
   new_class:=gen_random_uuid();
   INSERT INTO public.classes SELECT (jsonb_populate_record(NULL::public.classes,to_jsonb(cl)||jsonb_build_object('id',new_class,'curso_id',spec.course))).*
   FROM public.classes cl WHERE cl.id=src.classe_id AND cl.escola_id=s;
   INSERT INTO public.curso_curriculos SELECT (jsonb_populate_record(NULL::public.curso_curriculos,to_jsonb(c)||jsonb_build_object('id',spec.curriculum,'curso_id',spec.course,'classe_id',new_class))).*
   FROM public.curso_curriculos c WHERE c.id=src.curso_curriculo_id AND c.escola_id=s;
   INSERT INTO public.curso_matriz SELECT (jsonb_populate_record(NULL::public.curso_matriz,to_jsonb(src)||jsonb_build_object('id',spec.matrix,'curso_id',spec.course,'classe_id',new_class,'curso_curriculo_id',spec.curriculum))).*;
   INSERT INTO public.turmas SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object('id',spec.turma,'curso_id',spec.course,'classe_id',new_class,'nome',spec.turma_nome,'turma_codigo',spec.turma_codigo))).* FROM public.turmas t WHERE t.escola_id=s AND t.id='a7000000-0000-4000-8000-000000000005';
 END LOOP;
END $cross$;
INSERT INTO public.escola_user_polos SELECT escola_id,'a7000000-0000-4000-8000-000000000022'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
-- The reduced school-setup fixture omits the historical curricular eligibility
-- function. Install a transaction-scoped stand-in that excludes one optional
-- registration; the candidate must still call the actual function name.
DO $eligibility_fixture$
BEGIN
 IF to_regprocedure('internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)') IS NULL THEN
   EXECUTE $create$CREATE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid)
     RETURNS boolean LANGUAGE sql STABLE AS $f$
       SELECT $1='a7000000-0000-4000-8000-000000000001'::uuid
         AND $2<>'a7000000-0000-4000-8000-000000000138'::uuid AND $3 IS NOT NULL
     $f$$create$;
   PERFORM set_config('fixture.shared_roster_eligibility_shim','true',true);
 END IF;
END $eligibility_fixture$;
INSERT INTO public.matriculas(id,escola_id,session_id,turma_id,ano_letivo,ativo,status)
SELECT
 ('a7000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 CASE WHEN n=137 THEN 'a7000000-0000-4000-8000-000000000002'::uuid ELSE 'a7000000-0000-4000-8000-000000000001'::uuid END,
 CASE WHEN n=136 THEN 'a7000000-0000-4000-8000-000000000004'::uuid ELSE 'a7000000-0000-4000-8000-000000000003'::uuid END,
 CASE WHEN n IN (131,136,137) THEN 'a7000000-0000-4000-8000-000000000005'::uuid
      WHEN n IN (132,133,134,135,138) THEN 'a7000000-0000-4000-8000-000000000096'::uuid
      ELSE 'a7000000-0000-4000-8000-000000000113'::uuid END,
 (SELECT ano FROM public.anos_letivos WHERE id='a7000000-0000-4000-8000-000000000003'),
 n<>134,
 CASE n WHEN 132 THEN 'ativa' WHEN 133 THEN 'active'
        WHEN 135 THEN 'pendente' WHEN 139 THEN 'cancelada' ELSE 'ativo' END
FROM generate_series(131,139) n;
