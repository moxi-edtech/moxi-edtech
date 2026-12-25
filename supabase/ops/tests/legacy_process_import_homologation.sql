-- Run only in classe homologacao in the same transaction as candidate (remove its COMMIT).
-- Synthetic school and batch are rolled back; do not execute against production.

DO $test$
DECLARE
 z constant uuid:=gen_random_uuid();
 b constant uuid:=gen_random_uuid();
 a constant uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af';
 actor uuid; batch uuid; revision uuid; r record; pupil uuid; other_pupil uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM escolas WHERE id=z) THEN RAISE EXCEPTION 'FIXTURE_EXISTS'; END IF;
 SELECT eu.user_id INTO STRICT actor FROM escola_users eu JOIN profiles p ON p.user_id=eu.user_id WHERE eu.escola_id=a AND eu.papel IN ('admin','admin_financeiro','secretaria','admin_escola','staff_admin') AND p.role::text NOT IN ('super_admin','global_admin') LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO escolas(id,nome,slug,login_sigla,status,preservar_numero_processo_legado) VALUES(z,'Legacy fixture A','legacy-sql-fixture-a','LGA','ativa',true),(b,'Legacy fixture B','legacy-sql-fixture-b','LGB','ativa',true);
 INSERT INTO escola_users(escola_id,user_id,papel,tenant_type) VALUES(z,actor,'secretaria','k12'),(b,actor,'secretaria','k12');
 INSERT INTO import_migrations(escola_id) VALUES(z) RETURNING id INTO batch;
 INSERT INTO staging_alunos(import_id,escola_id,nome,data_nascimento,bi_numero,numero_processo,raw_data,row_number) VALUES(batch,z,'Fixture Um Processo',date '2011-03-01','000000001LA001','4339','{}',1);
 revision:=gen_random_uuid();
 UPDATE import_migrations SET status='validado',staging_revision=revision,total_rows=1 WHERE id=batch;
 SELECT * INTO r FROM execute_student_staging(batch,z,revision,'onboarding',NULL);
 IF r.imported<>1 OR r.errors<>0 THEN RAISE EXCEPTION 'IMPORT_NEW % %',r.imported,r.errors; END IF;
 SELECT id INTO STRICT pupil FROM alunos WHERE escola_id=z AND numero_processo='004339' AND numero_processo_legado='4339';
 IF build_numero_login(z,'004339')<>'LGA004339' THEN RAISE EXCEPTION 'LOGIN'; END IF;
 INSERT INTO alunos(escola_id,nome,data_nascimento) VALUES(z,'Fixture Admissao Nova',date '2012-03-01') RETURNING id INTO other_pupil;
 IF NOT EXISTS(SELECT 1 FROM alunos WHERE id=other_pupil AND numero_processo='004340') THEN RAISE EXCEPTION 'NEXT_PROCESS'; END IF;
 SELECT * INTO r FROM importar_alunos_v4(batch,z,'onboarding',NULL);
 IF r.imported<>1 OR r.errors<>0 OR NOT EXISTS(SELECT 1 FROM alunos WHERE id=pupil AND numero_processo='004339') THEN RAISE EXCEPTION 'REIMPORT % %',r.imported,r.errors; END IF;
 INSERT INTO import_migrations(escola_id) VALUES(z) RETURNING id INTO batch;
 INSERT INTO staging_alunos(import_id,escola_id,nome,data_nascimento,bi_numero,numero_processo,raw_data,row_number) VALUES
 (batch,z,'Fixture Colisao Oficial',date '2011-03-02',NULL,'4340','{}',1),
 (batch,z,'Fixture Sem Numero',date '2011-03-03',NULL,NULL,'{}',2),
 (batch,z,'Fixture Excesso Numero',date '2011-03-04',NULL,'1000000','{}',3),
 (batch,z,'Fixture Zero Numero',date '2011-03-05',NULL,'0','{}',4),
 (batch,z,'Fixture Fonte Contraditoria',date '2011-03-06',NULL,'2757','{"NUMERO_PROCESSO":"2758"}',5),
 (batch,z,'Fixture Duplicado A',date '2011-03-07',NULL,'2757','{}',6),
 (batch,z,'Fixture Duplicado B',date '2011-03-08',NULL,'002757','{}',7),
 (batch,z,'Fixture Um Processo',date '2011-03-01','000000001LA001','2850','{}',8),
 (batch,z,'Fixture Legado Livre',date '2011-03-09',NULL,'4315','{}',9),
 (batch,z,'Fixture Login Ocupado',date '2011-03-10',NULL,'4314','{}',10);
 -- Reserve the candidate login on a different identity for this rolled-back test.
 UPDATE profiles SET numero_processo_login='LGA004314' WHERE user_id=actor;
 SELECT * INTO r FROM importar_alunos_v4(batch,z,'onboarding',NULL);
 IF r.imported<>1 OR r.errors<>9 THEN RAISE EXCEPTION 'REJECTION_COUNTS % %',r.imported,r.errors; END IF;
 IF (SELECT count(*) FROM alunos WHERE escola_id=z)<>3 OR NOT EXISTS(SELECT 1 FROM alunos WHERE escola_id=z AND numero_processo='004315' AND numero_processo_legado='4315') THEN RAISE EXCEPTION 'WRONG_ROWS'; END IF;
 INSERT INTO import_migrations(escola_id) VALUES(a) RETURNING id INTO batch;
 INSERT INTO staging_alunos(import_id,escola_id,nome,data_nascimento,numero_processo,raw_data,row_number) VALUES(batch,a,'Fixture Outra Escola',date '2011-04-01','4339','{}',1);
 revision:=gen_random_uuid();
 UPDATE import_migrations SET status='validado',staging_revision=revision,total_rows=1 WHERE id=batch;
 SELECT * INTO r FROM execute_student_staging(batch,a,revision,'onboarding',NULL);
 IF r.imported<>1 OR r.errors<>0 OR NOT EXISTS(SELECT 1 FROM alunos WHERE escola_id=a AND import_id=batch AND numero_processo_legado='4339' AND numero_processo<>'004339') THEN RAISE EXCEPTION 'OTHER_SCHOOL % %',r.imported,r.errors; END IF;
 -- A second opted-in school may use the same legacy process with its own prefix.
 INSERT INTO import_migrations(escola_id) VALUES(b) RETURNING id INTO batch;
 INSERT INTO staging_alunos(import_id,escola_id,nome,data_nascimento,numero_processo,raw_data,row_number) VALUES(batch,b,'Fixture Segundo Tenant',date '2011-05-01','4339','{}',1);
 revision:=gen_random_uuid();
 UPDATE import_migrations SET status='validado',staging_revision=revision,total_rows=1 WHERE id=batch;
 SELECT * INTO r FROM execute_student_staging(batch,b,revision,'onboarding',NULL);
 IF r.imported<>1 OR r.errors<>0 OR NOT EXISTS(SELECT 1 FROM alunos WHERE escola_id=b AND numero_processo='004339' AND numero_processo_legado='4339') OR build_numero_login(b,'004339')<>'LGB004339' THEN RAISE EXCEPTION 'SECOND_OPT_IN % %',r.imported,r.errors; END IF;
 IF EXISTS(SELECT 1 FROM escolas WHERE id=a AND preservar_numero_processo_legado) THEN RAISE EXCEPTION 'DEFAULT_CHANGED'; END IF;
 BEGIN
  PERFORM importar_alunos_v4(batch,z,'onboarding',NULL);
  RAISE EXCEPTION 'CROSS_TENANT_NOT_REJECTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $test$;
SELECT 'PASS: legacy, sequence, reimport, 9 invalid/conflict rows, canonical staging wrapper, two opt-in tenants, default opt-out, cross-tenant' AS result;
ROLLBACK;