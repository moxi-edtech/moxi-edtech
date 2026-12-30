DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 a uuid:='00000000-0000-4000-8000-000000000003'; b uuid:='00000000-0000-4000-8000-000000000004'; c uuid:='00000000-0000-4000-8000-000000000005';
 m uuid:='00000000-0000-4000-8000-000000000006'; legacy uuid:='00000000-0000-4000-8000-000000000007'; untracked uuid:='00000000-0000-4000-8000-000000000008';
 u uuid:='00000000-0000-4000-8000-000000000009';
 p uuid:='00000000-0000-4000-8000-000000000010'; p2 uuid:='00000000-0000-4000-8000-000000000011';
 da uuid:='00000000-0000-4000-8000-000000000012'; db uuid:='00000000-0000-4000-8000-000000000013'; dc uuid:='00000000-0000-4000-8000-000000000014';
 o uuid:='00000000-0000-4000-8000-000000000015'; slot_a uuid:='00000000-0000-4000-8000-000000000016'; slot_b uuid:='00000000-0000-4000-8000-000000000017';
 day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-2;
 move timestamptz; observed timestamptz;
BEGIN
 move:=(day+time '12:00') AT TIME ZONE 'Africa/Luanda';
 observed:=move-interval '3 days';
 INSERT INTO public.anos_letivos VALUES(y,s,extract(year from day),true,NULL);
 INSERT INTO public.turmas VALUES(a,s,y,y,extract(year from day),'ativo','ABERTO'),(b,s,y,y,extract(year from day),'ativo','ABERTO'),(c,s,y,y,extract(year from day),'ativo','ABERTO');
 INSERT INTO public.matriculas VALUES(m,s,u,b,y,extract(year from day)),(legacy,s,gen_random_uuid(),b,y,extract(year from day)),(untracked,s,gen_random_uuid(),b,y,extract(year from day));
 INSERT INTO public.turma_disciplinas VALUES(da,s,a),(db,s,b),(dc,s,c);
 INSERT INTO public.periodos_letivos VALUES(p,s,y,'TRIMESTRE',NULL,day-10,day+5),(p2,s,y,'TRIMESTRE',NULL,day+6,day+12);
 INSERT INTO klasse_presence_private.institutional_staff_rollout VALUES(s,false);
 INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,target_class_id,effective_at,effective_local_date,event_kind,actor_id,tx)
 VALUES(s,m,u,y,1,a,observed,(observed AT TIME ZONE 'Africa/Luanda')::date,'observed',u,1);
 INSERT INTO internal.academic_class_membership_events_v1(school_id,enrollment_id,student_id,academic_year_id,seq,source_class_id,target_class_id,effective_at,effective_local_date,event_kind,actor_id,confirmed_revision,tx)
 VALUES(s,m,u,y,2,a,b,move,day,'individual',u,repeat('a',32),2),
 (s,legacy,(SELECT aluno_id FROM public.matriculas WHERE id=legacy),y,1,a,b,move,day,'individual',u,repeat('b',32),3);
 -- A morning and B afternoon, wrong class C, date-only legacy/source, shared pair.
 INSERT INTO public.aulas VALUES
 ('00000000-0000-4000-8000-000000000021',s,da,day,move-interval '2 hours',time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000022',s,db,day,move+interval '2 hours',time '14:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000023',s,dc,day,move+interval '2 hours',time '14:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000024',s,da,day-1,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000025',s,da,day,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000026',s,da,day,move-interval '2 hours',time '10:00',o,slot_a,u),
 ('00000000-0000-4000-8000-000000000027',s,db,day,move-interval '2 hours',time '10:00',o,slot_b,u),
 ('00000000-0000-4000-8000-000000000028',s,db,day+1,NULL,time '10:00',NULL,NULL,u),
 ('00000000-0000-4000-8000-000000000029',s,da,day+1,NULL,time '10:00',NULL,NULL,u);
 INSERT INTO internal.shared_attendance_occurrences VALUES(o,s,y,day,u);
 INSERT INTO internal.shared_attendance_occurrence_members VALUES(o,s,day,a,da,slot_a),(o,s,day,b,db,slot_b);
 INSERT INTO public.frequencias VALUES
 ('00000000-0000-4000-8000-000000000031',s,m,'00000000-0000-4000-8000-000000000021',day,p,'falta'),
 ('00000000-0000-4000-8000-000000000032',s,m,'00000000-0000-4000-8000-000000000022',day,p,'presente'),
 ('00000000-0000-4000-8000-000000000033',s,m,'00000000-0000-4000-8000-000000000023',day,p,'presente'),
 ('00000000-0000-4000-8000-000000000034',s,legacy,'00000000-0000-4000-8000-000000000024',day-1,p,'falta'),
 ('00000000-0000-4000-8000-000000000035',s,m,'00000000-0000-4000-8000-000000000025',day,p,'falta'),
 ('00000000-0000-4000-8000-000000000036',s,m,'00000000-0000-4000-8000-000000000026',day,p,'presente'),
 ('00000000-0000-4000-8000-000000000037',s,untracked,NULL,day,p,'presente');
 -- Two conflicting records in one shared occurrence for the legacy case.
 INSERT INTO public.frequencias VALUES
 ('00000000-0000-4000-8000-000000000038',s,legacy,'00000000-0000-4000-8000-000000000026',day,p,'presente'),
 ('00000000-0000-4000-8000-000000000039',s,legacy,'00000000-0000-4000-8000-000000000027',day,p,'presente');
 INSERT INTO public.frequencia_status_periodo VALUES
 ('00000000-0000-4000-8000-000000000041',s,m,u,a,p),
 ('00000000-0000-4000-8000-000000000042',s,m,u,b,p),
 ('00000000-0000-4000-8000-000000000043',s,m,u,c,p),
 ('00000000-0000-4000-8000-000000000044',s,m,u,a,p2),
 ('00000000-0000-4000-8000-000000000045',s,m,u,b,p2);
END $seed$;
