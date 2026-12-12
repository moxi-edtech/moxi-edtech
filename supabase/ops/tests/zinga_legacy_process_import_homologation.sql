-- Run only in classe homologacao in the same transaction as candidate (remove its COMMIT).
-- Synthetic school and batch are rolled back; do not execute against production.

DO $test$
DECLARE
 z constant uuid:='28fd197c-06f7-47a0-a15d-b3a14073697e';
 a constant uuid:='4089c237-b2f8-4317-b2d5-8a9db07284af';
 actor uuid; batch uuid; r record; pupil uuid; other_pupil uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM escolas WHERE id=z) THEN RAISE EXCEPTION 'FIXTURE_EXISTS'; END IF;
 SELECT eu.user_id INTO STRICT actor FROM escola_users eu JOIN profiles p ON p.user_id=eu.user_id WHERE eu.escola_id=a AND eu.papel IN ('admin','admin_financeiro','secretaria','admin_escola','staff_admin') AND p.role::text NOT IN ('super_admin','global_admin') LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO escolas(id,nome,slug,login_sigla,status) VALUES(z,'Zinga SQL fixture','zinga-sql-fixture','COL','ativa');
 INSERT INTO escola_users(escola_id,user_id,papel,tenant_type) VALUES(z,actor,'secretaria','k12');
 INSERT INTO import_migrations(escola_id) VALUES(z) RETURNING id INTO batch;
 INSERT INTO staging_alunos(import_id,escola_id,nome,data_nascimento,bi_numero,numero_processo,raw_data,row_number) VALUES(batch,z,'Fixture Um Processo',date '2011-03-01','000000001LA001','4339','{}',1);
 SELECT * INTO r FROM importar_alunos_v4(batch,z,'cadastro',NULL);
 IF r.imported<>1 OR r.errors<>0 THEN RAISE EXCEPTION 'IMPORT_NEW % %',r.imported,r.errors; END IF;
 SELECT id INTO STRICT pupil FROM alunos WHERE escola_id=z AND numero_processo='004339' AND numero_processo_legado='4339';
 IF build_numero_login(z,'004339')<>'COL004339' THEN RAISE EXCEPTION 'LOGIN'; END IF;
 INSERT INTO alunos(escola_id,nome,data_nascimento) VALUES(z,'Fixture Admissao Nova',date '2012-03-01') RETURNING id INTO other_pupil;
 IF NOT EXISTS(SELECT 1 FROM alunos WHERE id=other_pupil AND numero_processo='004340') THEN RAISE EXCEPTION 'NEXT_PROCESS'; END IF;
 SELECT * INTO r FROM importar_alunos_v4(batch,z,'cadastro',NULL);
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
 (batch,z,'Fixture Legado Livre',date '2011-03-09',NULL,'4315','{}',9);
 SELECT * INTO r FROM importar_alunos_v4(batch,z,'cadastro',NULL);
 IF r.imported<>1 OR r.errors<>8 THEN RAISE EXCEPTION 'REJECTION_COUNTS % %',r.imported,r.errors; END IF;
 IF (SELECT count(*) FROM alunos WHERE escola_id=z)<>3 OR NOT EXISTS(SELECT 1 FROM alunos WHERE escola_id=z AND numero_processo='004315' AND numero_processo_legado='4315') THEN RAISE EXCEPTION 'WRONG_ROWS'; END IF;
 INSERT INTO import_migrations(escola_id) VALUES(a) RETURNING id INTO batch;
 INSERT INTO staging_alunos(import_id,escola_id,nome,data_nascimento,numero_processo,raw_data,row_number) VALUES(batch,a,'Fixture Outra Escola',date '2011-04-01','4339','{}',1);
 SELECT * INTO r FROM importar_alunos_v4(batch,a,'cadastro',NULL);
 IF r.imported<>1 OR r.errors<>0 OR NOT EXISTS(SELECT 1 FROM alunos WHERE escola_id=a AND import_id=batch AND numero_processo_legado='4339' AND numero_processo<>'004339') THEN RAISE EXCEPTION 'OTHER_SCHOOL % %',r.imported,r.errors; END IF;
 BEGIN
  PERFORM importar_alunos_v4(batch,z,'cadastro',NULL);
  RAISE EXCEPTION 'CROSS_TENANT_NOT_REJECTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $test$;
SELECT 'PASS: legacy, sequence, reimport, 8 invalid/conflict rows, other tenant, cross-tenant' AS result;
ROLLBACK;