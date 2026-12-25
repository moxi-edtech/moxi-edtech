\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA klasse_private;
CREATE SCHEMA cc_security;
CREATE FUNCTION public.f(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT lpad(n::text,32,'0')::uuid$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT public.f(99)$$;
CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.live',true)='yes'$$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT public.f(1)$$;
CREATE FUNCTION public.user_has_role_in_school(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION klasse_private.is_pedagogical_principal() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION klasse_private.pedagogical_domain_restricted(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION klasse_private.has_academic_capability(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.f(1) AND $2='reports.academic' AND current_setting('fixture.cap',true)='yes'$$;
CREATE FUNCTION cc_security.allowed_turma(uuid,uuid,integer) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.f(1) AND $2<>public.f(9)$$;
CREATE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=public.f(1) AND $2<>public.f(18)$$;
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY, escola_id uuid, ano integer);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid,session_id uuid,ano_letivo_id uuid,ano_letivo integer,classe_id uuid,curso_id uuid,nome text,turno text);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,numero integer,tipo text,offering_id uuid);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo integer,status text);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,sexo text);
CREATE TABLE public.historico_anos(matricula_id uuid,aluno_id uuid,turma_id uuid,escola_id uuid,ano_letivo_id uuid,ano_letivo integer,snapshot_status text,data_fechamento date,resultado_final text,status_final text);
CREATE TABLE public.boletim_fixture(matricula_id uuid,aluno_id uuid,turma_id uuid,escola_id uuid,ano_letivo integer,trimestre integer,conta_para_media_med boolean,status text,has_missing boolean,needs_config boolean,nota_final numeric,total_notas integer);
CREATE VIEW public.vw_boletim_por_matricula AS SELECT * FROM public.boletim_fixture;
CREATE TABLE public.cursos(id uuid,escola_id uuid,nome text);
CREATE TABLE public.classes(id uuid,escola_id uuid,nome text);
INSERT INTO public.anos_letivos VALUES(f(2),f(1),2026),(f(3),f(1),2025);
INSERT INTO public.turmas VALUES(f(8),f(1),f(2),f(2),2026,f(4),f(5),'A','Manhã'),
 (f(9),f(1),f(2),f(2),2026,f(4),f(5),'Proibida','Manhã');
INSERT INTO public.classes VALUES(f(4),f(1),'7.ª');
INSERT INTO public.cursos VALUES(f(5),f(1),'Geral');
INSERT INTO public.periodos_letivos VALUES(f(7),f(1),f(2),1,'TRIMESTRE',NULL),(f(6),f(1),f(3),1,'TRIMESTRE',NULL);
INSERT INTO public.alunos SELECT f(i),f(1),CASE WHEN i=12 THEN NULL WHEN i%2=0 THEN 'F' ELSE 'M' END FROM generate_series(11,18) i;
INSERT INTO public.matriculas SELECT f(i+100),f(1),f(i),f(CASE WHEN i=17 THEN 9 ELSE 8 END),f(2),2026,
 CASE i WHEN 13 THEN 'transferido' WHEN 14 THEN 'anulado' WHEN 15 THEN 'desistente' ELSE 'ativo' END FROM generate_series(11,18) i;
INSERT INTO public.historico_anos VALUES
 (f(111),f(11),f(8),f(1),f(2),2026,'fechado','2027-07-01','aprovado',NULL),
 (f(112),f(12),f(8),f(1),f(2),2026,'aberto','2027-07-01','reprovado',NULL),
 (f(116),f(16),f(8),f(1),f(2),2026,'fechado','2027-07-01','reprovado',NULL);
INSERT INTO public.boletim_fixture VALUES
 (f(111),f(11),f(8),f(1),2026,1,true,NULL,false,false,0,2),
 (f(112),f(12),f(8),f(1),2026,1,true,NULL,true,false,9,1),
 (f(116),f(16),f(8),f(1),2026,2,true,NULL,false,false,10,2);
\ir ../candidates/mapa_aproveitamento_resumo_v1.sql
DO $test$
DECLARE r jsonb; x jsonb;
BEGIN
 IF has_function_privilege('anon','public.klasse_mapa_aproveitamento_resumo_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege('service_role','public.klasse_mapa_aproveitamento_resumo_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Map RPC executable outside authenticated role'; END IF;
 PERFORM set_config('fixture.live','yes',true),set_config('fixture.cap','yes',true);
 r:=public.klasse_mapa_aproveitamento_resumo_v1(f(1),f(2),NULL,NULL);
 SELECT j INTO x FROM jsonb_array_elements(r->'linhas') j WHERE j->>'nivel'='total' AND j->>'segmento'='TOTAL';
 IF x IS NULL OR NOT x @> '{"matriculados":6,"positivos":1,"negativos":1,"avaliados":2,"por_avaliar":1,"desistidos":1,"anulados":1,"transferidos":1}'
 THEN RAISE EXCEPTION 'Wrong annual totals: %',x; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'linhas') j WHERE j->>'nivel'='total' AND j->>'segmento'='ND' AND (j->>'por_avaliar')::int=1)
 THEN RAISE EXCEPTION 'Unknown gender was not preserved'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(r->'linhas') j WHERE j->>'turma_nome'='Proibida')
 THEN RAISE EXCEPTION 'Outside class leaked'; END IF;
 r:=public.klasse_mapa_aproveitamento_resumo_v1(f(1),f(2),f(7),f(8));
 SELECT j INTO x FROM jsonb_array_elements(r->'linhas') j WHERE j->>'nivel'='turma' AND j->>'segmento'='TOTAL';
 IF x IS NULL OR NOT x @> '{"com_alguma_classificacao":1,"sem_classificacao":2,"positivos":null,"negativos":null,"avaliados":null}'
 THEN RAISE EXCEPTION 'Quarterly coverage counted verdict, missing or wrong term: %',x; END IF;
 BEGIN PERFORM public.klasse_mapa_aproveitamento_resumo_v1(f(1),f(2),f(6),NULL); RAISE EXCEPTION 'Other year period was accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_mapa_aproveitamento_resumo_v1(f(11),f(2),NULL,NULL); RAISE EXCEPTION 'Other tenant was accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.klasse_mapa_aproveitamento_resumo_v1(f(1),f(2),NULL,f(9)); RAISE EXCEPTION 'Outside class was accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.cap','no',true);
 BEGIN PERFORM public.klasse_mapa_aproveitamento_resumo_v1(f(1),f(2),NULL,NULL); RAISE EXCEPTION 'Missing report permission was accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
SELECT 'MAPA_APROVEITAMENTO_RESUMO_PASSED';
