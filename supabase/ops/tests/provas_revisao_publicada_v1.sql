-- Revisão de provas publicadas (issue #721, fatia 1): autor, autoridade,
-- secretaria, isolamento, revogação, CAS, realizada vs por agendar,
-- multi-turma, idempotência, publicada intacta, histórico preservado.
-- Pré-condição: candidato provas_revisao_publicada_v1.sql aplicado.
-- Fixture sintética completa; tudo revertido no fim.
\set ON_ERROR_STOP on
BEGIN;
-- Montagem sintética sem triggers de outros domínios; reactivados antes
-- das asserções, que correm com todas as guardas reais.
SET LOCAL session_replication_role='replica';
-- Actores: diretor, professor autor atribuído, professor não atribuído,
-- secretaria, diretor de outra escola.
INSERT INTO auth.users(id) VALUES
 ('f0000000-0000-4000-8000-000000000101'),('f0000000-0000-4000-8000-000000000102'),
 ('f0000000-0000-4000-8000-000000000103'),('f0000000-0000-4000-8000-000000000104'),
 ('f0000000-0000-4000-8000-000000000105');
INSERT INTO auth.sessions(id,user_id) VALUES
 ('f0000000-0000-4000-8000-000000000201','f0000000-0000-4000-8000-000000000101'),
 ('f0000000-0000-4000-8000-000000000202','f0000000-0000-4000-8000-000000000102'),
 ('f0000000-0000-4000-8000-000000000203','f0000000-0000-4000-8000-000000000103'),
 ('f0000000-0000-4000-8000-000000000204','f0000000-0000-4000-8000-000000000104'),
 ('f0000000-0000-4000-8000-000000000205','f0000000-0000-4000-8000-000000000105');
INSERT INTO public.profiles(user_id,nome,role) VALUES
 ('f0000000-0000-4000-8000-000000000101','Diretor Teste','diretor'),
 ('f0000000-0000-4000-8000-000000000102','Professor Teste','professor'),
 ('f0000000-0000-4000-8000-000000000103','Professor Outro','professor'),
 ('f0000000-0000-4000-8000-000000000104','Secretaria Teste','secretaria'),
 ('f0000000-0000-4000-8000-000000000105','Diretor Estrangeiro','diretor')
 ON CONFLICT (user_id) DO UPDATE SET nome=EXCLUDED.nome, role=EXCLUDED.role;
INSERT INTO public.escolas(id,nome,slug,login_sigla,status,tenant_type) VALUES
 ('e5c00000-0000-4000-8000-000000000101','Escola Revisão Teste','escola-revisao-teste','ERT','ativa','k12'),
 ('e5c00000-0000-4000-8000-000000000102','Escola Estrangeira Teste','escola-estrangeira-teste','EET','ativa','k12');
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES
 ('e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000101','k12','diretor'),
 ('e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000102','k12','professor'),
 ('e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000103','k12','professor'),
 ('e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000104','k12','secretaria'),
 ('e5c00000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000105','k12','diretor');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled)
 VALUES('e5c00000-0000-4000-8000-000000000101',true)
 ON CONFLICT (school_id) DO UPDATE SET enabled=true;
-- Tenant da sessão: triggers de currículo forçam escola_id a partir dele.
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','f0000000-0000-4000-8000-000000000102','session_id','f0000000-0000-4000-8000-000000000202','escola_id','e5c00000-0000-4000-8000-000000000101')::text,true);
SELECT set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000102',true);
-- Contexto académico mínimo válido para provas_opcoes.
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo)
 VALUES('a9010000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101',2025,'2025-09-01','2027-07-31',true);
INSERT INTO public.cursos(id,escola_id,codigo,nome)
 VALUES('c9010000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','GERAL','Ensino Geral');
INSERT INTO public.classes(id,escola_id,nome,curso_id,ano_letivo_id)
 VALUES('c1a50000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','7ª Classe','c9010000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101');
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome)
 VALUES('d15c0000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','Matemática');
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,ano_letivo_id,version,status,classe_id)
 VALUES('c0cc0000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','c9010000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101',1,'published','c1a50000-0000-4000-8000-000000000101');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,ativo,curso_curriculo_id)
 VALUES('9a710000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','c9010000-0000-4000-8000-000000000101','c1a50000-0000-4000-8000-000000000101','d15c0000-0000-4000-8000-000000000101',true,'c0cc0000-0000-4000-8000-000000000101');
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,tipo,numero,data_inicio,data_fim)
 VALUES('9e210000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101','TRIMESTRE',1,'2025-09-01','2027-07-31');
INSERT INTO public.professores(id,escola_id,profile_id)
 VALUES('960f0000-0000-4000-8000-000000000102','e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000102');
INSERT INTO public.turmas(id,escola_id,nome,ano_letivo,session_id,classe_id,curso_id,ano_letivo_id,status_validacao,status_fecho)
 VALUES('70a10000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','7ª A',2025,'a9010000-0000-4000-8000-000000000101','c1a50000-0000-4000-8000-000000000101','c9010000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101','ativo','ABERTO'),
       ('70a10000-0000-4000-8000-000000000102','e5c00000-0000-4000-8000-000000000101','7ª B',2025,'a9010000-0000-4000-8000-000000000101','c1a50000-0000-4000-8000-000000000101','c9010000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101','ativo','ABERTO');
SELECT set_config('request.jwt.claims',jsonb_build_object('sub','f0000000-0000-4000-8000-000000000104','session_id','f0000000-0000-4000-8000-000000000204','escola_id','e5c00000-0000-4000-8000-000000000101')::text,true);
SELECT set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000104',true);
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,avaliacao_disciplina_id)
 VALUES('7d150000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','70a10000-0000-4000-8000-000000000101','9a710000-0000-4000-8000-000000000101','d15c0000-0000-4000-8000-000000000101'),
       ('7d150000-0000-4000-8000-000000000102','e5c00000-0000-4000-8000-000000000101','70a10000-0000-4000-8000-000000000102','9a710000-0000-4000-8000-000000000101','d15c0000-0000-4000-8000-000000000101')
 ON CONFLICT (escola_id,turma_id,curso_matriz_id) DO UPDATE SET id=EXCLUDED.id;
INSERT INTO public.turma_disciplinas_professores(escola_id,turma_id,disciplina_id,professor_id)
 VALUES('e5c00000-0000-4000-8000-000000000101','70a10000-0000-4000-8000-000000000101','d15c0000-0000-4000-8000-000000000101','960f0000-0000-4000-8000-000000000102'),
       ('e5c00000-0000-4000-8000-000000000101','70a10000-0000-4000-8000-000000000102','d15c0000-0000-4000-8000-000000000101','960f0000-0000-4000-8000-000000000102');
-- Prova aprovada sem data (caso Curtume), sem aprovador fabricado, com o
-- snapshot baseline que o candidato cria na activação.
INSERT INTO public.provas_pedagogicas(id,escola_id,autor_id,ano_letivo_id,curso_matriz_id,apresentacao,tipo_prova,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,estado,versao,autor_tipo)
 VALUES('96090000-0000-4000-8000-000000000101','e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000102','a9010000-0000-4000-8000-000000000101','9a710000-0000-4000-8000-000000000101','automatica','trimestral','Prova publicada','7ª Classe','Matemática','2025/2026',1,90,'A','[{"tipo":"discursiva","texto":"Pergunta original","linhas":2,"cotacao_cent":2000}]','aprovada',3,'usuario');
INSERT INTO public.provas_pedagogicas_versoes(escola_id,prova_id,estado,base_versao,autor_id,tipo_prova,apresentacao,titulo,duracao,serie,conteudo)
 VALUES('e5c00000-0000-4000-8000-000000000101','96090000-0000-4000-8000-000000000101','publicada',3,'f0000000-0000-4000-8000-000000000102','trimestral','automatica','Prova publicada',90,'A','[{"tipo":"discursiva","texto":"Pergunta original","linhas":2,"cotacao_cent":2000}]');

SET LOCAL session_replication_role='origin';
-- Helper de sessão: sub + session_id coerentes para a guarda viva.
CREATE OR REPLACE FUNCTION pg_temp.act_as(p_user uuid,p_session uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
 PERFORM set_config('request.jwt.claim.sub',p_user::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'session_id',p_session,'escola_id','e5c00000-0000-4000-8000-000000000101')::text,true);
END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000202');
DO $test$
DECLARE a uuid:='e5c00000-0000-4000-8000-000000000101'; b uuid:='e5c00000-0000-4000-8000-000000000102';
 p uuid:='96090000-0000-4000-8000-000000000101'; r public.provas_pedagogicas;
 rev uuid; rv integer; dados jsonb;
BEGIN
 -- Gate fechado por defeito.
 BEGIN PERFORM public.provas_mutar(a,p,3,'iniciar_revisao',NULL);
   RAISE EXCEPTION 'gate fechado permitiu iniciar';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout
   SET provas_revisao_publicada_enabled=true
 WHERE school_id='e5c00000-0000-4000-8000-000000000101';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE a uuid:='e5c00000-0000-4000-8000-000000000101'; b uuid:='e5c00000-0000-4000-8000-000000000102';
 p uuid:='96090000-0000-4000-8000-000000000101'; r public.provas_pedagogicas;
 rev uuid; rv integer; dados jsonb;
BEGIN
 -- Professor autor atribuído inicia; repetir é idempotente.
 r:=public.provas_mutar(a,p,3,'iniciar_revisao',NULL);
 r:=public.provas_mutar(a,p,3,'iniciar_revisao',NULL);
 SELECT id,revisao_versao INTO STRICT rev,rv FROM public.provas_pedagogicas_versoes
  WHERE prova_id=p AND estado='revisao_rascunho';
 IF (SELECT count(*) FROM public.provas_pedagogicas_versoes WHERE prova_id=p
     AND estado IN ('revisao_rascunho','revisao_em_revisao'))<>1 THEN
   RAISE EXCEPTION 'idempotência falhou'; END IF;
 PERFORM set_config('test.rev',rev::text,true);
 -- Guardar revisão não toca na publicada.
 dados:=jsonb_build_object('revisao_id',rev,'revisao_versao',rv,'titulo','Prova revista',
   'conteudo','[{"tipo":"discursiva","texto":"Pergunta revista","linhas":2,"cotacao_cent":2000}]'::jsonb);
 r:=public.provas_mutar(a,p,3,'guardar_revisao',dados);
 IF r.versao<>3 OR r.titulo<>'Prova publicada'
    OR r.conteudo->0->>'texto'<>'Pergunta original' THEN
   RAISE EXCEPTION 'publicada mudou durante revisão'; END IF;
 -- CAS da revisão velho -> conflito.
 BEGIN PERFORM public.provas_mutar(a,p,3,'guardar_revisao',dados);
   RAISE EXCEPTION 'CAS velho aceite';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 -- Contexto académico imutável.
 SELECT revisao_versao INTO rv FROM public.provas_pedagogicas_versoes WHERE id=rev;
 BEGIN PERFORM public.provas_mutar(a,p,3,'guardar_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv,'trimestre',2));
   RAISE EXCEPTION 'contexto mudou na revisão';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Submeter; professor nunca publica a própria revisão.
 r:=public.provas_mutar(a,p,3,'submeter_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv));
 SELECT revisao_versao INTO rv FROM public.provas_pedagogicas_versoes WHERE id=rev;
 BEGIN PERFORM public.provas_mutar(a,p,3,'publicar_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv));
   RAISE EXCEPTION 'professor publicou revisão';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Isolamento: outra escola não inicia nem lê.
 BEGIN PERFORM public.provas_mutar(b,p,3,'iniciar_revisao',NULL);
   RAISE EXCEPTION 'tenant estrangeiro iniciou revisão';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('test.rv',rv::text,true);
END $test$;
-- Professor não atribuído não propõe nem lê a revisão.
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000103','f0000000-0000-4000-8000-000000000203');
DO $test$ BEGIN
 IF EXISTS(SELECT 1 FROM public.provas_pedagogicas_versoes
           WHERE prova_id='96090000-0000-4000-8000-000000000101') THEN
   RAISE EXCEPTION 'professor não atribuído leu revisão'; END IF;
 BEGIN PERFORM public.provas_mutar('e5c00000-0000-4000-8000-000000000101',
   '96090000-0000-4000-8000-000000000101',3,'iniciar_revisao',NULL);
   RAISE EXCEPTION 'professor não atribuído iniciou';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
-- Secretaria nunca lê revisão pendente nem snapshots.
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000104','f0000000-0000-4000-8000-000000000204');
DO $test$ BEGIN
 IF EXISTS(SELECT 1 FROM public.provas_pedagogicas_versoes
           WHERE prova_id='96090000-0000-4000-8000-000000000101') THEN
   RAISE EXCEPTION 'secretaria leu revisão'; END IF;
 BEGIN PERFORM public.provas_mutar('e5c00000-0000-4000-8000-000000000101',
   '96090000-0000-4000-8000-000000000101',3,'publicar_revisao',
   jsonb_build_object('revisao_id',current_setting('test.rev')::uuid,
                      'revisao_versao',current_setting('test.rv')::integer));
   RAISE EXCEPTION 'secretaria publicou revisão';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
-- Autoridade devolve, professor corrige e submete, autoridade publica.
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000201');
DO $test$
DECLARE a uuid:='e5c00000-0000-4000-8000-000000000101';
 p uuid:='96090000-0000-4000-8000-000000000101'; r public.provas_pedagogicas;
 rev uuid:=current_setting('test.rev')::uuid; rv integer:=current_setting('test.rv')::integer;
BEGIN
 -- Arquivar com revisão pendente é recusado.
 BEGIN PERFORM public.provas_mutar(a,p,3,'arquivar',NULL);
   RAISE EXCEPTION 'arquivou com revisão pendente';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 r:=public.provas_mutar(a,p,3,'devolver_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv));
 SELECT revisao_versao INTO rv FROM public.provas_pedagogicas_versoes WHERE id=rev;
 PERFORM set_config('test.rv',rv::text,true);
END $test$;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000202');
DO $test$
DECLARE a uuid:='e5c00000-0000-4000-8000-000000000101';
 p uuid:='96090000-0000-4000-8000-000000000101'; r public.provas_pedagogicas;
 rev uuid:=current_setting('test.rev')::uuid; rv integer:=current_setting('test.rv')::integer;
BEGIN
 r:=public.provas_mutar(a,p,3,'submeter_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv));
 SELECT revisao_versao INTO rv FROM public.provas_pedagogicas_versoes WHERE id=rev;
 PERFORM set_config('test.rv',rv::text,true);
END $test$;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000201');
DO $test$
DECLARE a uuid:='e5c00000-0000-4000-8000-000000000101';
 p uuid:='96090000-0000-4000-8000-000000000101'; r public.provas_pedagogicas;
 rev uuid:=current_setting('test.rev')::uuid; rv integer:=current_setting('test.rv')::integer;
BEGIN
 r:=public.provas_mutar(a,p,3,'publicar_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv));
 IF r.versao<>4 OR r.estado<>'aprovada' OR r.titulo<>'Prova revista'
    OR r.conteudo->0->>'texto'<>'Pergunta revista' OR r.aprovado_por IS NULL THEN
   RAISE EXCEPTION 'publicação da revisão falhou'; END IF;
 -- Retry idempotente com CAS antigo não re-publica.
 r:=public.provas_mutar(a,p,3,'publicar_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv));
 IF r.versao<>4 THEN RAISE EXCEPTION 'retry re-publicou'; END IF;
 -- Histórico: anterior substituída, nova publicada, sem conteúdo na auditoria.
 IF NOT EXISTS(SELECT 1 FROM public.provas_pedagogicas_versoes
   WHERE prova_id=p AND estado='substituida' AND titulo='Prova publicada')
 OR NOT EXISTS(SELECT 1 FROM public.provas_pedagogicas_versoes
   WHERE id=rev AND estado='publicada' AND base_versao=4) THEN
   RAISE EXCEPTION 'histórico não preservado'; END IF;
END $test$;
RESET ROLE;
DO $test$ BEGIN
 IF EXISTS(SELECT 1 FROM public.audit_logs WHERE entity_id='96090000-0000-4000-8000-000000000101'
   AND acao LIKE 'PROVA_REVISAO%' AND details::text LIKE '%Pergunta%') THEN
   RAISE EXCEPTION 'auditoria com conteúdo'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE entity_id='96090000-0000-4000-8000-000000000101'
   AND acao='PROVA_REVISAO_PUBLICAR') THEN RAISE EXCEPTION 'auditoria em falta'; END IF;
END $test$;
-- Realizada por data própria passada bloqueia; por agendar permite.
INSERT INTO public.provas_pedagogicas(id,escola_id,autor_id,ano_letivo_id,curso_matriz_id,apresentacao,tipo_prova,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,estado,versao,autor_tipo,data_realizacao,hora_inicio)
 VALUES('96090000-0000-4000-8000-000000000102','e5c00000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000102','a9010000-0000-4000-8000-000000000101','9a710000-0000-4000-8000-000000000101','automatica','trimestral','Prova realizada','7ª Classe','Matemática','2025/2026',1,90,'A','[{"tipo":"discursiva","texto":"Pergunta","linhas":2,"cotacao_cent":2000}]','aprovada',1,'usuario',(now() AT TIME ZONE 'Africa/Luanda')::date-1,'08:00');
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000202');
DO $test$ BEGIN
 BEGIN PERFORM public.provas_mutar('e5c00000-0000-4000-8000-000000000101',
   '96090000-0000-4000-8000-000000000102',1,'iniciar_revisao',NULL);
   RAISE EXCEPTION 'editou prova já realizada';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $test$;
RESET ROLE;
-- Multi-turma: uma realizou (confirmada), outra futura -> bloqueia.
-- Sem a realização, agendamento futuro permite mas fixa duração/data/tipo.
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000101','f0000000-0000-4000-8000-000000000201');
INSERT INTO public.calendario_avaliacoes(escola_id,ano_letivo_id,periodo_letivo_id,turma_id,turma_disciplina_id,tipo,descricao,data,inicio,fim,estado,prova_id,realizacao_confirmada_em)
 VALUES('e5c00000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101','9e210000-0000-4000-8000-000000000101','70a10000-0000-4000-8000-000000000101','7d150000-0000-4000-8000-000000000101','Prova trimestral','Prova revista',(now() AT TIME ZONE 'Africa/Luanda')::date+7,'08:00','09:30','publicado','96090000-0000-4000-8000-000000000101',NULL),
       ('e5c00000-0000-4000-8000-000000000101','a9010000-0000-4000-8000-000000000101','9e210000-0000-4000-8000-000000000101','70a10000-0000-4000-8000-000000000102','7d150000-0000-4000-8000-000000000102','Prova trimestral','Prova revista',(now() AT TIME ZONE 'Africa/Luanda')::date-1,'08:00','09:30','publicado','96090000-0000-4000-8000-000000000101',NULL);
UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=clock_timestamp(), realizacao_confirmada_por='f0000000-0000-4000-8000-000000000101'
 WHERE prova_id='96090000-0000-4000-8000-000000000101' AND turma_id='70a10000-0000-4000-8000-000000000102';
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000202');
DO $test$ BEGIN
 BEGIN PERFORM public.provas_mutar('e5c00000-0000-4000-8000-000000000101',
   '96090000-0000-4000-8000-000000000101',4,'iniciar_revisao',NULL);
   RAISE EXCEPTION 'editou com turma já realizada';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $test$;
RESET ROLE;
-- Fixture: realização confirmada é imutável por desenho; cancelar o evento
-- da turma B é manipulação de cenário, não caminho do produto.
SET LOCAL session_replication_role='replica';
DELETE FROM public.calendario_avaliacoes
 WHERE prova_id='96090000-0000-4000-8000-000000000101'
   AND turma_id='70a10000-0000-4000-8000-000000000102';
SET LOCAL session_replication_role='origin';
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000202');
DO $test$
DECLARE a uuid:='e5c00000-0000-4000-8000-000000000101';
 p uuid:='96090000-0000-4000-8000-000000000101'; r public.provas_pedagogicas;
 rev uuid; rv integer;
BEGIN
 r:=public.provas_mutar(a,p,4,'iniciar_revisao',NULL);
 SELECT id,revisao_versao INTO STRICT rev,rv FROM public.provas_pedagogicas_versoes
  WHERE prova_id=p AND estado='revisao_rascunho';
 BEGIN PERFORM public.provas_mutar(a,p,4,'guardar_revisao',
   jsonb_build_object('revisao_id',rev,'revisao_versao',rv,'duracao',60));
   RAISE EXCEPTION 'mudou duração com agendamento activo';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('test.rev2',rev::text,true);
 PERFORM set_config('test.rv2',rv::text,true);
END $test$;
RESET ROLE;
-- Revogação: sem vínculo, o professor deixa de propor/guardar.
DELETE FROM public.escola_users
 WHERE escola_id='e5c00000-0000-4000-8000-000000000101'
   AND user_id='f0000000-0000-4000-8000-000000000102';
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as('f0000000-0000-4000-8000-000000000102','f0000000-0000-4000-8000-000000000202');
DO $test$ BEGIN
 BEGIN PERFORM public.provas_mutar('e5c00000-0000-4000-8000-000000000101',
   '96090000-0000-4000-8000-000000000101',4,'guardar_revisao',
   jsonb_build_object('revisao_id',current_setting('test.rev2')::uuid,
                      'revisao_versao',current_setting('test.rv2')::integer,
                      'titulo','Sem vínculo'));
   RAISE EXCEPTION 'revogado guardou revisão';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS provas revisão publicada: gate, autor, autoridade, secretaria, isolamento, revogação, CAS, realizada, multi-turma, idempotência, publicada intacta, histórico';
