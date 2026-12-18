\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(9),'escola_id',fid(1))::text,true),
 set_config('fixture.live','yes',true),set_config('fixture.cap','yes',true),set_config('fixture.eligible','yes',true);
-- Stub only the existing normalizer boundary; its real collation is unchanged.
CREATE OR REPLACE FUNCTION public.normalize_search_text(VARIADIC parts text[]) RETURNS text LANGUAGE sql IMMUTABLE
AS $$SELECT lower(translate(btrim(array_to_string(parts,' ')),'áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ','aaaaeeioooucAAAAEEIOOOUC'))$$;
INSERT INTO public.alunos(id,escola_id,nome) SELECT fid(2000+i),fid(1),
 (CASE WHEN i=1 THEN 'Á' ELSE 'A' END)||'luno '||lpad(i::text,2,'0') FROM generate_series(1,55)i;
INSERT INTO public.matriculas(id,escola_id,aluno_id,turma_id,session_id,ano_letivo,status,ativo,numero_chamada)
SELECT fid(3000+i),fid(1),fid(2000+i),fid(3),fid(2),2026,'ativo',true,57-i FROM generate_series(1,55)i;
CREATE OR REPLACE FUNCTION cc_security.allowed_aluno(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE
AS $$SELECT $1=public.current_tenant_escola_id() AND ($2=public.fid(7) OR EXISTS(SELECT 1 FROM generate_series(1,55)i WHERE $2=public.fid(2000+i)))$$;
CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE
AS $fixture$SELECT $1=public.current_tenant_escola_id() AND ($2=public.fid(8) OR EXISTS(SELECT 1 FROM generate_series(1,55)i WHERE $2=public.fid(3000+i))) AND $3=public.fid(6) AND current_setting('fixture.eligible',true)='yes'$fixture$;
DO $test$
DECLARE first_page jsonb; last_page jsonb; one jsonb; ids integer;
 scope jsonb:=jsonb_build_object('year',fid(2),'turma',fid(3),'subject',fid(5),'offering',fid(6),'term',3,'offset',0);
BEGIN
 first_page:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope);
 last_page:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||'{"offset":50}'::jsonb);
 SELECT count(DISTINCT x->>'matricula_id') INTO ids FROM jsonb_array_elements((first_page->'items')||(last_page->'items')) x;
 IF ids<>56 OR jsonb_array_length(first_page->'items')<>50 OR jsonb_array_length(last_page->'items')<>6
  OR first_page->>'has_more'<>'true' OR last_page->>'has_more'<>'false'
  OR first_page#>>'{items,0,nome}' IS DISTINCT FROM 'Áluno 01'
  OR first_page#>>'{items,0,numero_chamada}' IS DISTINCT FROM '56'
  OR first_page#>>'{items,49,nome}' IS DISTINCT FROM 'Aluno 50'
  OR last_page#>>'{items,0,nome}' IS DISTINCT FROM 'Aluno 51'
  OR last_page#>>'{items,5,nome}' IS DISTINCT FROM 'Sintético'
 THEN RAISE EXCEPTION 'ALPHABETIC_ROSTER_NOT_GLOBAL % %',first_page,last_page; END IF;
 one:=klasse_private.pedagogical_grade_entry_read(fid(1),'entry_roster',scope||jsonb_build_object('matricula',fid(3055)));
 IF jsonb_array_length(one->'items')<>1 OR one#>>'{items,0,matricula_id}' IS DISTINCT FROM fid(3055)::text
 THEN RAISE EXCEPTION 'INDIVIDUAL_SCOPE_CHANGED'; END IF;
END $test$;
ROLLBACK;
SELECT 'PEDAGOGICAL_ALPHABETIC_ROSTER_56_FIXTURE_PASSED';
