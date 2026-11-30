-- Disposable PostgreSQL 17 fixture; never execute in production.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA internal; CREATE SCHEMA extensions;
CREATE FUNCTION public.aid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.uid',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.school',true),'')::uuid $$;
CREATE FUNCTION public.has_access_to_escola(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL AND $1=public.current_tenant_escola_id() $$;
-- Role resolver copied from live catalog on 2026-11-30. Identity/tenant
-- claims are synthetic in this disposable database; no production users.
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text,role text,PRIMARY KEY(escola_id,user_id));
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.check_super_admin_role() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE user_id=auth.uid() AND papel IN ('super_admin','global_admin')) $$;
CREATE OR REPLACE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
BEGIN
  IF public.check_super_admin_role() THEN
    RETURN true;
  END IF;

  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.escola_users eu
    WHERE eu.escola_id = p_escola_id
      AND eu.user_id = v_uid
      AND eu.papel = ANY (
        ARRAY(
          SELECT DISTINCT expanded.role_name
          FROM unnest(coalesce(p_roles, ARRAY[]::text[])) AS requested(role_name)
          CROSS JOIN LATERAL (
            VALUES
              (lower(trim(requested.role_name))),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'staff_admin' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_escola' END),
              (CASE WHEN lower(trim(requested.role_name)) IN ('admin', 'staff_admin', 'admin_escola') THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'financeiro' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'secretaria_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_financeiro' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretaria' END),
              (CASE WHEN lower(trim(requested.role_name)) = 'secretaria' THEN 'admin_secretario' END)
          ) AS expanded(role_name)
          WHERE expanded.role_name IS NOT NULL
        )
      )
  );
END;
$function$
;

CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano integer NOT NULL,ativo boolean NOT NULL);
CREATE TABLE public.turmas(id uuid PRIMARY KEY,escola_id uuid NOT NULL,curso_id uuid NOT NULL,classe_id uuid NOT NULL,ano_letivo_id uuid REFERENCES public.anos_letivos,session_id uuid,ano_letivo integer NOT NULL);
CREATE TABLE public.periodos_letivos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,ano_letivo_id uuid REFERENCES public.anos_letivos,tipo text NOT NULL,numero smallint NOT NULL);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid NOT NULL,curso_id uuid NOT NULL,ano_letivo_id uuid NOT NULL,classe_id uuid,version integer NOT NULL,status text NOT NULL);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid NOT NULL,curso_id uuid NOT NULL,classe_id uuid NOT NULL,disciplina_id uuid NOT NULL,curso_curriculo_id uuid REFERENCES public.curso_curriculos,ativo boolean NOT NULL DEFAULT true,carga_horaria_semanal integer NOT NULL DEFAULT 2,classificacao text DEFAULT 'core',entra_no_horario boolean DEFAULT true,periodos_ativos integer[] DEFAULT ARRAY[1,2,3],avaliacao_mode text DEFAULT 'inherit_school',avaliacao_disciplina_id uuid,avaliacao_modelo_id uuid,conta_para_media_med boolean DEFAULT true,created_at timestamptz DEFAULT now(),ordem integer DEFAULT 1);
CREATE TABLE public.modelos_avaliacao(id uuid PRIMARY KEY,escola_id uuid NOT NULL,is_default boolean,updated_at timestamptz DEFAULT now());
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,turma_id uuid REFERENCES public.turmas,curso_matriz_id uuid REFERENCES public.curso_matriz,professor_id uuid,carga_horaria_semanal integer,classificacao text,entra_no_horario boolean,periodos_ativos integer[],avaliacao_mode text,avaliacao_disciplina_id uuid,modelo_avaliacao_id uuid,conta_para_media_med boolean,UNIQUE(escola_id,turma_id,curso_matriz_id));
CREATE TABLE public.avaliacoes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid NOT NULL,turma_disciplina_id uuid REFERENCES public.turma_disciplinas,periodo_letivo_id uuid REFERENCES public.periodos_letivos,ano_letivo integer,trimestre smallint,nome text,tipo text,peso numeric,nota_max numeric,UNIQUE(escola_id,turma_disciplina_id,ano_letivo,trimestre,tipo));
CREATE TABLE public.notas(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),avaliacao_id uuid REFERENCES public.avaliacoes,valor numeric);
-- Stub only the pre-existing publish validator's success/failure interface.
-- The real candidate guard, sync function and wrapper are loaded unchanged.
CREATE FUNCTION public.curriculo_publish_single(p_escola_id uuid,p_curso_id uuid,p_ano_letivo_id uuid,p_version integer,p_rebuild_turmas boolean,p_classe_id uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE plpgsql AS $$
DECLARE target uuid; prev uuid;
BEGIN
 IF p_rebuild_turmas THEN RAISE EXCEPTION 'DESTRUCTIVE_LOW_LEVEL_CALL'; END IF;
 SELECT id INTO target FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND ano_letivo_id=p_ano_letivo_id AND version=p_version AND classe_id=p_classe_id;
 SELECT id INTO prev FROM public.curso_curriculos WHERE escola_id=p_escola_id AND curso_id=p_curso_id AND ano_letivo_id=p_ano_letivo_id AND status='published' AND classe_id=p_classe_id;
 IF target IS NULL OR p_classe_id=public.aid(32) AND p_version=3 THEN
   RETURN QUERY SELECT false,'synthetic validation failure',NULL::uuid,NULL::uuid,'["pending"]'::jsonb,1; RETURN;
 END IF;
 UPDATE public.curso_curriculos SET status='archived' WHERE id=prev AND id<>target;
 UPDATE public.curso_curriculos SET status='published' WHERE id=target;
 RETURN QUERY SELECT true,'published',target,prev,'[]'::jsonb,0;
END $$;
CREATE FUNCTION public.curriculo_publish_legacy(uuid,uuid,uuid,integer,boolean)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE sql AS $$ SELECT false,'legacy fixture not available',NULL::uuid,NULL::uuid,'[]'::jsonb,0 $$;

INSERT INTO public.anos_letivos VALUES (aid(10),aid(1),2026,true),(aid(11),aid(1),2025,false),(aid(12),aid(2),2026,true);
INSERT INTO public.turmas VALUES (aid(20),aid(1),aid(30),aid(31),aid(10),aid(10),2026),(aid(21),aid(1),aid(30),aid(31),aid(11),aid(11),2025),(aid(22),aid(2),aid(30),aid(31),aid(12),aid(12),2026),(aid(23),aid(1),aid(30),aid(32),aid(10),aid(10),2026),(aid(24),aid(1),aid(30),aid(31),aid(10),aid(10),2026);
INSERT INTO public.periodos_letivos VALUES (aid(40),aid(1),aid(10),'TRIMESTRE',1),(aid(41),aid(1),aid(11),'TRIMESTRE',1),(aid(42),aid(2),aid(12),'TRIMESTRE',1),(aid(43),aid(1),aid(10),'TRIMESTRE',2),(aid(44),aid(1),aid(10),'TRIMESTRE',3),(aid(45),aid(1),aid(11),'TRIMESTRE',2);
INSERT INTO public.curso_curriculos VALUES
(aid(50),aid(1),aid(30),aid(10),aid(31),1,'published'),
(aid(51),aid(1),aid(30),aid(10),aid(31),2,'draft'),
(aid(52),aid(1),aid(30),aid(10),aid(31),3,'draft'),
(aid(53),aid(1),aid(30),aid(10),aid(32),2,'published'),
(aid(54),aid(1),aid(30),aid(10),aid(32),3,'draft'),
(aid(55),aid(1),aid(30),aid(11),aid(31),1,'published'),
(aid(56),aid(2),aid(30),aid(12),aid(31),1,'published'),
(aid(57),aid(1),aid(30),aid(10),aid(31),4,'draft'),
(aid(58),aid(1),aid(30),aid(10),aid(31),0,'archived');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria_semanal) VALUES
(aid(60),aid(1),aid(30),aid(31),aid(80),aid(50),2),
(aid(61),aid(1),aid(30),aid(31),aid(80),aid(51),2),
(aid(62),aid(1),aid(30),aid(31),aid(81),aid(51),2),
(aid(63),aid(1),aid(30),aid(31),aid(80),aid(52),2),
(aid(64),aid(1),aid(30),aid(31),aid(81),aid(52),2),
(aid(65),aid(1),aid(30),aid(32),aid(80),aid(53),2),
(aid(66),aid(1),aid(30),aid(32),aid(80),aid(54),2),
(aid(67),aid(1),aid(30),aid(31),aid(80),aid(55),2),
(aid(68),aid(2),aid(30),aid(31),aid(80),aid(56),2),
(aid(69),aid(1),aid(30),aid(31),aid(80),aid(57),3),
(aid(70),aid(1),aid(30),aid(31),aid(81),aid(57),2),
(aid(71),aid(1),aid(30),aid(31),aid(82),aid(58),2);
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,periodos_ativos,avaliacao_disciplina_id) VALUES
(aid(90),aid(1),aid(20),aid(60),aid(100),2,ARRAY[1,2,3],aid(80)),
(aid(91),aid(1),aid(21),aid(67),NULL,2,ARRAY[1],aid(80)),
(aid(92),aid(2),aid(22),aid(68),NULL,2,ARRAY[1],aid(80)),
(aid(93),aid(1),aid(23),aid(65),NULL,2,ARRAY[1],aid(80)),
(aid(94),aid(1),aid(20),aid(71),NULL,2,ARRAY[1],aid(82)),
(aid(95),aid(1),aid(24),aid(60),NULL,2,ARRAY[1],aid(80));
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max) VALUES
(aid(200),aid(1),aid(90),aid(40),2026,1,'MAC','MAC',1,20),
(aid(201),aid(1),aid(91),aid(40),2026,1,'MAC','MAC',1,20);
INSERT INTO public.notas(avaliacao_id,valor) VALUES(aid(200),15),(aid(201),12);
INSERT INTO public.escola_users VALUES
(aid(1),aid(1000),'admin','staff'),
(aid(1),aid(1001),'admin_escola','staff'),
(aid(1),aid(1002),'admin_financeiro','staff'),
(aid(1),aid(1003),'secretaria','staff'),
(aid(1),aid(1004),'financeiro','staff'),
(aid(1),aid(1005),'professor','staff'),
(aid(1),aid(1006),'aluno','staff'),
(aid(1),aid(1007),'formacao_admin','staff'),
(aid(1),aid(1008),'formacao_secretaria','staff'),
(aid(1),aid(1009),'formador','staff'),
(aid(1),aid(1010),'admin_secretaria','staff'),
(aid(1),aid(1011),'diretor','staff'),
(aid(1),aid(1012),'staff_admin','staff'),
(aid(1),aid(1013),'super_admin','staff'),
(aid(2),aid(1014),'admin','staff');
-- RLS remains in place when the candidate functions execute as caller.
GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.anos_letivos,public.turmas,public.periodos_letivos,public.curso_curriculos,public.curso_matriz,public.modelos_avaliacao,public.turma_disciplinas,public.avaliacoes TO authenticated;
DO $$ DECLARE t text; BEGIN
 FOR t IN SELECT unnest(ARRAY['anos_letivos','turmas','periodos_letivos','curso_curriculos','curso_matriz','modelos_avaliacao','turma_disciplinas','avaliacoes']) LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY fixture_tenant ON public.%I TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id())',t);
 END LOOP;
END $$;

-- Exact write-role predicate from the production matrix, curriculum and
-- offering policies. The SELECT fixture is school-scoped for all members.
DO $roles$
DECLARE t text; predicate text:='escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id, ARRAY[''admin_escola'',''admin'',''admin_financeiro'',''admin_secretaria'',''diretor'',''super_admin'',''global_admin''])';
BEGIN
 FOR t IN SELECT unnest(ARRAY['curso_curriculos','curso_matriz','turma_disciplinas']) LOOP
  EXECUTE format('DROP POLICY fixture_tenant ON public.%I',t);
  EXECUTE format('CREATE POLICY fixture_read ON public.%I FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id())',t);
  EXECUTE format('CREATE POLICY fixture_insert ON public.%I FOR INSERT TO authenticated WITH CHECK(%s)',t,predicate);
  EXECUTE format('CREATE POLICY fixture_update ON public.%I FOR UPDATE TO authenticated USING(%s) WITH CHECK(%s)',t,predicate,predicate);
  EXECUTE format('CREATE POLICY fixture_delete ON public.%I FOR DELETE TO authenticated USING(%s)',t,predicate);
 END LOOP;
END $roles$;
GRANT TRUNCATE,TRIGGER,REFERENCES ON public.curso_curriculos,public.curso_matriz,public.turma_disciplinas,public.avaliacoes TO anon,authenticated;
