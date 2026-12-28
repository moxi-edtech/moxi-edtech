-- Additional dirty/historical evidence inserted BEFORE installing the
-- occurrence fences, only inside the dedicated disposable phase-2b database.
DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 a uuid:='00000000-0000-4000-8000-000000000003'; b uuid:='00000000-0000-4000-8000-000000000004';
 unrelated uuid:='00000000-0000-4000-8000-000000000050';
 m uuid:='00000000-0000-4000-8000-000000000006'; complete uuid:='00000000-0000-4000-8000-000000000051';
 empty_m uuid:='00000000-0000-4000-8000-000000000052';
 u uuid:='00000000-0000-4000-8000-000000000009'; c_student uuid:='00000000-0000-4000-8000-000000000053';
 e_student uuid:='00000000-0000-4000-8000-000000000054';
 p uuid:='00000000-0000-4000-8000-000000000010'; p2 uuid:='00000000-0000-4000-8000-000000000011';
 da uuid:='00000000-0000-4000-8000-000000000012'; db uuid:='00000000-0000-4000-8000-000000000013';
 db2 uuid:='00000000-0000-4000-8000-000000000055';
 day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-2;
 move timestamptz; observed timestamptz;
BEGIN
 move:=(day+time '12:00') AT TIME ZONE 'Africa/Luanda'; observed:=move-interval '3 days';
 INSERT INTO public.configuracoes_escola VALUES(s,80);
 INSERT INTO public.turmas VALUES(unrelated,s,y,y,extract(year from day),'ativo','ABERTO');
 INSERT INTO public.turma_disciplinas VALUES(db2,s,b);
 INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo)
 VALUES(complete,s,c_student,b,y,extract(year from day)),(empty_m,s,e_student,b,y,extract(year from day));
 INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,target_class_id,effective_at,effective_local_date,event_kind,actor_id,tx)
 VALUES(s,complete,c_student,y,1,a,observed,(observed AT TIME ZONE 'Africa/Luanda')::date,'observed',u,101),
       (s,empty_m,e_student,y,1,b,observed,(observed AT TIME ZONE 'Africa/Luanda')::date,'observed',u,102);
 INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,source_class_id,target_class_id,effective_at,effective_local_date,event_kind,actor_id,confirmed_revision,tx)
 VALUES(s,complete,c_student,y,2,a,b,move,day,'individual',u,repeat('c',32),103);
 INSERT INTO public.aulas VALUES
 ('00000000-0000-4000-8000-000000000056',s,da,day-1,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000057',s,db,day+1,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000058',s,db2,day+1,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000059',s,db,day+6,NULL,time '10:00',NULL,NULL,u);
 INSERT INTO public.frequencias VALUES
 ('00000000-0000-4000-8000-000000000060',s,m,NULL,day,p,'atraso'),
 ('00000000-0000-4000-8000-000000000061',s,m,'00000000-0000-4000-8000-000000000057',day+1,p2,'presente'),
 ('00000000-0000-4000-8000-000000000062',s,m,'00000000-0000-4000-8000-000000000059',day+6,p,'presente'),
 ('00000000-0000-4000-8000-000000000063',s,complete,'00000000-0000-4000-8000-000000000056',day-1,p,'falta'),
 ('00000000-0000-4000-8000-000000000064',s,complete,'00000000-0000-4000-8000-000000000057',day+1,NULL,'presente'),
 ('00000000-0000-4000-8000-000000000065',s,complete,'00000000-0000-4000-8000-000000000058',day+1,p,'justificada'),
 -- One foreign physical row referencing the same enrollment is not owned
 -- by s. It must not be included in any aggregate for s.
 ('00000000-0000-4000-8000-000000000066',gen_random_uuid(),complete,'00000000-0000-4000-8000-000000000058',day+1,p,'presente');
END $seed$;
-- Baseline old recorded arithmetic for untracked learner and snapshot of all
-- fixture rows for before/after parity.
CREATE TABLE internal.qa_period_before AS SELECT to_jsonb(f) AS row_data FROM public.frequencias f;
CREATE TABLE internal.qa_period_summary_before AS SELECT to_jsonb(f) AS row_data FROM public.frequencia_status_periodo f;
CREATE TABLE internal.qa_period_legacy_before AS
 SELECT to_jsonb(s) AS row_data FROM public.frequencia_resumo_periodo('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000010') s
 WHERE matricula_id='00000000-0000-4000-8000-000000000008';
