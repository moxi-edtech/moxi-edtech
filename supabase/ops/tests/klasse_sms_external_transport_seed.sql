-- Two synthetic schools for a disposable copy of the full schema.
SET session_replication_role=replica;
INSERT INTO auth.users(id,email) VALUES('20000000-0000-4000-8000-000000000001','root@example.test'),('20000000-0000-4000-8000-000000000002','school@example.test');
INSERT INTO public.profiles(user_id,nome,email,role) VALUES('20000000-0000-4000-8000-000000000001','QA Central','root@example.test','super_admin'),('20000000-0000-4000-8000-000000000002','QA Escola','school@example.test','admin');
INSERT INTO public.escolas(id,nome,slug,status) VALUES('10000000-0000-4000-8000-000000000001','Alfa','alfa','ativa'),('10000000-0000-4000-8000-000000000002','Beta','beta','ativa');
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','k12','admin');
SET session_replication_role=origin;
