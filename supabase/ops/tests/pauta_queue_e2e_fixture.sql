-- Only loaded into the empty, disposable pedagogical-domains CI fixture.
-- Add the real FK identities required by PostgREST embedding and two known
-- synthetic rosters. No test writes a job, official PDF or success state.
BEGIN;
-- Real institutional routing resolves id and slug; the reduced API fixture had no slug.
ALTER TABLE public.escolas ADD COLUMN IF NOT EXISTS slug text;
UPDATE public.escolas SET slug='pauta-qa-'||right(id::text,12) WHERE slug IS NULL;
ALTER TABLE public.profiles ADD COLUMN current_escola_id uuid, ADD COLUMN created_at timestamptz DEFAULT now();
-- The middleware queries the actor's self profile and FK-embedded membership.
-- Mirror the actual schema, limiting the disposable fixture to live own rows.
ALTER TABLE public.escola_users ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.escola_users ADD FOREIGN KEY(escola_id) REFERENCES public.escolas(id);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
GRANT SELECT (user_id,current_escola_id,created_at) ON public.profiles TO authenticated;
CREATE POLICY fixture_portal_self_profile ON public.profiles FOR SELECT TO authenticated
 USING (user_id=auth.uid() AND public.klasse_auth_session_live());
CREATE POLICY fixture_portal_self_membership ON public.escola_users FOR SELECT TO authenticated
 USING (user_id=auth.uid() AND public.klasse_auth_session_live());

-- The real school-session and period readers use stable timestamps.
ALTER TABLE public.anos_letivos ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.periodos_letivos ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

-- Selected exact hosted stage definitions (read 2026-12-28) for the real
-- period route's preliminary legacy-role check. This disposable school has
-- no identity rollout membership-state records; the exact guard falls
-- through to the real legacy membership lookup, which must deny DP there.
CREATE SCHEMA IF NOT EXISTS klasse_identity;
ALTER TABLE public.escola_users ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
CREATE TABLE IF NOT EXISTS klasse_identity.membership_state(
 membership_id uuid PRIMARY KEY,state text NOT NULL,changed_at timestamptz NOT NULL DEFAULT now(),
 suspended_at timestamptz,session_valid_after timestamptz NOT NULL DEFAULT now(),legacy_blocked boolean NOT NULL DEFAULT false);
REVOKE ALL ON klasse_identity.membership_state FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_identity.legacy_allowed(p_school uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE member uuid; status text; blocked boolean;
BEGIN
 IF auth.uid() IS NULL OR p_school IS NULL THEN RETURN false; END IF;
 SELECT m.id,st.state,st.legacy_blocked INTO member,status,blocked
 FROM public.escola_users m JOIN klasse_identity.membership_state st ON st.membership_id=m.id
 WHERE m.escola_id=p_school AND m.user_id=auth.uid();
 IF NOT FOUND THEN RETURN true; END IF; -- No grant; old function still decides.
 RETURN status='active' AND NOT blocked AND klasse_identity.live_member(p_school)=member;
END $function$;
CREATE OR REPLACE FUNCTION public.safe_auth_uid()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_sub text;
BEGIN
  v_sub := nullif(current_setting('request.jwt.claim.sub', true), '');
  IF v_sub IS NOT NULL THEN
    BEGIN
      RETURN v_sub::uuid;
    EXCEPTION WHEN others THEN
      v_sub := NULL;
    END;
  END IF;

  BEGIN
    v_sub := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub';
    RETURN v_sub::uuid;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
END;
$function$;
CREATE OR REPLACE FUNCTION public.user_has_role_in_school(p_escola_id uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public.safe_auth_uid();
BEGIN
  IF NOT klasse_identity.legacy_allowed(p_escola_id) THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM unnest(coalesce(p_roles,ARRAY[]::text[])) AS requested(r) WHERE lower(trim(r))='professor') THEN
    IF public.klasse_identity_teacher_role_granted(p_escola_id) THEN RETURN true; END IF;
    IF NOT public.klasse_identity_legacy_role_allowed(p_escola_id,'teacher') THEN
      p_roles := ARRAY(SELECT r FROM unnest(coalesce(p_roles,ARRAY[]::text[])) AS roles(r)
        WHERE lower(trim(r)) IS DISTINCT FROM 'professor');
    END IF;
  END IF;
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
$function$;
REVOKE EXECUTE ON FUNCTION public.user_has_role_in_school(uuid,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.user_has_role_in_school(uuid,text[]) TO authenticated;

ALTER TABLE public.turmas ADD COLUMN diretor_turma_id uuid;
ALTER TABLE public.turmas ADD FOREIGN KEY(curso_id) REFERENCES public.cursos(id), ADD FOREIGN KEY(classe_id) REFERENCES public.classes(id);
ALTER TABLE public.curso_matriz ADD COLUMN avaliacao_mode text, ADD COLUMN avaliacao_modelo_id uuid, ADD COLUMN avaliacao_disciplina_id uuid, ADD COLUMN obrigatoria boolean DEFAULT true, ADD COLUMN grupo_opcao_turma text;
ALTER TABLE public.curso_matriz ADD CONSTRAINT curso_matriz_disciplina_id_fkey FOREIGN KEY(disciplina_id) REFERENCES public.disciplinas_catalogo(id) ON DELETE RESTRICT;
ALTER TABLE public.curso_matriz ADD CONSTRAINT curso_matriz_avaliacao_disciplina_fk FOREIGN KEY(avaliacao_disciplina_id) REFERENCES public.disciplinas_catalogo(id) ON DELETE SET NULL;
ALTER TABLE public.turma_disciplinas ADD COLUMN avaliacao_modelo_snapshot jsonb;
ALTER TABLE public.turma_disciplinas ADD UNIQUE(id), ADD FOREIGN KEY(curso_matriz_id) REFERENCES public.curso_matriz(id);
ALTER TABLE public.matriculas ADD FOREIGN KEY(aluno_id) REFERENCES public.alunos(id);
ALTER TABLE public.alunos ADD COLUMN data_nascimento date, ADD COLUMN sexo text;
ALTER TABLE public.avaliacoes ADD PRIMARY KEY(id), ADD COLUMN ano_letivo integer DEFAULT 2026;
ALTER TABLE public.notas ADD COLUMN escola_id uuid, ADD FOREIGN KEY(avaliacao_id) REFERENCES public.avaliacoes(id);
ALTER TABLE public.calendario_templates ADD PRIMARY KEY(id);
ALTER TABLE public.calendario_template_items ADD FOREIGN KEY(template_id) REFERENCES public.calendario_templates(id);
INSERT INTO public.calendarios_oficiais_anos(ano_base,estado,versao_documento,data_inicio,data_fim)
 VALUES(2026,'PUBLICADO','fixture-qa-calendar','2026-09-01','2027-08-31');
INSERT INTO public.calendario_templates(id,ano_base,calendario_canonico_ano,is_oficial,estado,versao_documento,data_inicio,data_fim)
 VALUES('99000000-0000-4000-8000-000000000001',2026,2026,true,'PUBLICADO','fixture-qa-calendar','2026-09-01','2027-08-31');
INSERT INTO public.calendario_template_items(id,template_id,tipo,numero,data_inicio,data_fim,peso)
 SELECT ('99000000-0000-4000-8000-00000000000'||(n+1))::uuid,'99000000-0000-4000-8000-000000000001','PERIODO_LETIVO',n,
  (ARRAY['2026-09-01','2027-01-05','2027-04-15'])[n]::date,(ARRAY['2026-12-28','2027-04-01','2027-08-31'])[n]::date,1
 FROM generate_series(1,3) n;
UPDATE public.periodos_letivos p SET source_template_id=i.template_id,source_item_id=i.id,source_version='fixture-qa-calendar',data_inicio=i.data_inicio,data_fim=i.data_fim,peso=i.peso
 FROM public.calendario_template_items i WHERE p.numero=i.numero AND p.ano_letivo_id='20000000-0000-4000-8000-000000000001';
-- The pre-existing fixture deliberately includes an offer linked to a draft.
-- Here the happy-path roster is two specific published offerings per turma.
DELETE FROM public.turma_disciplinas WHERE curso_matriz_id='70000000-0000-4000-8000-000000000003';
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,periodos_ativos)
 VALUES('00000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000002',ARRAY[1]);
UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=
 CASE WHEN curso_matriz_id='70000000-0000-4000-8000-000000000002'
 THEN '{"version":1,"estado":"resolvido","tipo":"trimestral","componentes":[{"code":"MAC","peso":1,"ativo":true},{"code":"NPP","peso":1,"ativo":true},{"code":"NPT","peso":1,"ativo":true}],"formula":{}}'::jsonb
 ELSE '{"version":1,"estado":"resolvido","tipo":"trimestral","componentes":[{"code":"MAC","peso":50,"ativo":true},{"code":"NPT","peso":50,"ativo":true}],"formula":{}}'::jsonb END;
UPDATE public.matriculas SET ativo=false,status='cancelada' WHERE turma_id IN('80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002')
 AND id NOT IN('b0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000046');
UPDATE public.alunos SET nome=CASE WHEN id='a0000000-0000-4000-8000-000000000001' THEN 'Aluno QA Alfa' ELSE 'Aluno QA Beta' END,data_nascimento='2010-01-01',sexo='M'
 WHERE id IN('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000046');
INSERT INTO public.avaliacoes(id,turma_disciplina_id,trimestre,tipo,ano_letivo)
 SELECT gen_random_uuid(),td.id,1,c.tipo,2026 FROM public.turma_disciplinas td
 CROSS JOIN (VALUES('MAC'),('NPP'),('NPT')) c(tipo)
 WHERE td.turma_id IN('80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002')
 AND (c.tipo<>'NPP' OR td.curso_matriz_id='70000000-0000-4000-8000-000000000002');
INSERT INTO public.notas(id,avaliacao_id,matricula_id,valor,is_isento,escola_id)
 SELECT gen_random_uuid(),av.id,m.id,CASE av.tipo WHEN 'MAC' THEN 12 WHEN 'NPP' THEN 6 ELSE 18 END,false,m.escola_id
 FROM public.avaliacoes av JOIN public.turma_disciplinas td ON td.id=av.turma_disciplina_id
 JOIN public.matriculas m ON m.turma_id=td.turma_id AND m.ativo;
-- Actual canonical eligibility helpers are loaded by the fixture setup
-- from the repository; all rows below are schema-only prerequisites.
CREATE TABLE internal.boletim_refresh_state(singleton boolean PRIMARY KEY,refreshed_version bigint,dirty_version bigint);
INSERT INTO internal.boletim_refresh_state VALUES(true,0,0);
GRANT SELECT ON public.escolas,public.classes,public.cursos,public.calendario_templates,public.calendario_template_items,public.calendarios_oficiais_anos,public.periodos_letivos TO authenticated;
GRANT SELECT ON public.escolas,public.classes,public.cursos,public.disciplinas_catalogo,public.anos_letivos,public.periodos_letivos,public.turmas,public.curso_matriz,public.turma_disciplinas,public.alunos,public.matriculas,public.avaliacoes,public.notas,public.pautas_oficiais TO service_role;
GRANT SELECT,UPDATE ON public.pautas_lote_jobs,public.pautas_lote_itens TO service_role;
-- The base fixture revokes all audit access to prove raw user isolation.
-- Match the installed production grants needed by the existing canonical
-- SECURITY INVOKER cancellation finalizer; no human/anon grant or RLS change.
GRANT INSERT ON public.audit_logs TO service_role;
GRANT USAGE ON SEQUENCE public.audit_logs_id_seq TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
