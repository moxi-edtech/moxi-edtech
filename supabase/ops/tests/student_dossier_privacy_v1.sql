-- Run only on a disposable PostgreSQL 17 database.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.test.school',true),'')::uuid $$;
CREATE TABLE public.profiles(user_id uuid, role text, deleted_at timestamptz);
CREATE TABLE public.escola_users(escola_id uuid, user_id uuid, papel text);
CREATE TABLE public.alunos(id uuid primary key, escola_id uuid, nome text, nome_completo text, foto_url text, status text,
 numero_processo text, bi_numero text, data_nascimento date, encarregado_nome text, responsavel text, encarregado_telefone text,
 telefone_responsavel text, responsavel_contato text, endereco text, provincia text, campos_extras jsonb, codigo_ativacao text);
CREATE TABLE public.anos_letivos(escola_id uuid, ano int, ativo boolean);
CREATE TABLE public.classes(id uuid, nome text);
CREATE TABLE public.cursos(id uuid, nome text, codigo text, course_code text);
CREATE TABLE public.turmas(id uuid, nome text, turno text, turma_codigo text, turma_code text, classe_id uuid, curso_id uuid, ano_letivo int);
CREATE TABLE public.matriculas(id uuid, escola_id uuid, aluno_id uuid, ano_letivo int, status text, data_matricula date, numero_matricula text, turma_id uuid, created_at timestamptz);
CREATE TABLE public.mensalidades(id uuid, escola_id uuid, aluno_id uuid, matricula_id uuid, mes_referencia int, ano_referencia int, ano_letivo int,
 valor_previsto numeric, valor_pago_total numeric, status text, data_vencimento date, data_pagamento_efetiva date);
-- Exact pre-change function definitions captured from the installed catalog,
-- not a fabricated reduced implementation. Used only for this fixture.
CREATE OR REPLACE FUNCTION public.get_aluno_dossier(p_escola_id uuid, p_aluno_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_aluno jsonb;
  v_matriculas jsonb;
  v_financeiro jsonb;
  v_ano_letivo int;
  v_matricula_ativa jsonb;
  v_matricula_ativa_id uuid;
BEGIN
  SELECT to_jsonb(a.*) INTO v_aluno
  FROM public.alunos a
  WHERE a.id = p_aluno_id
    AND a.escola_id = p_escola_id;

  IF v_aluno IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT al.ano
    INTO v_ano_letivo
  FROM public.anos_letivos al
  WHERE al.escola_id = p_escola_id
    AND al.ativo = true
  ORDER BY al.ano DESC NULLS LAST
  LIMIT 1;

  SELECT m.id, row_to_json(m.*)
    INTO v_matricula_ativa_id, v_matricula_ativa
  FROM (
    SELECT
      m.id,
      m.ano_letivo,
      m.status,
      m.data_matricula,
      m.numero_matricula,
      t.id AS turma_id,
      t.nome AS turma,
      t.turno,
      t.turma_codigo,
      t.turma_code,
      c.nome AS classe,
      t.ano_letivo AS turma_ano_letivo,
      cu.nome AS curso,
      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
    FROM public.matriculas m
    LEFT JOIN public.turmas t ON t.id = m.turma_id
    LEFT JOIN public.classes c ON c.id = t.classe_id
    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
    WHERE m.aluno_id = p_aluno_id
      AND m.escola_id = p_escola_id
      AND m.status IN ('ativo', 'ativa', 'active')
      AND (v_ano_letivo IS NULL OR m.ano_letivo = v_ano_letivo)
    ORDER BY m.data_matricula DESC NULLS LAST
    LIMIT 1
  ) m;

  SELECT jsonb_agg(row_to_json(m.*) ORDER BY m.ano_letivo DESC, m.data_matricula DESC)
    INTO v_matriculas
  FROM (
    SELECT
      m.id,
      m.ano_letivo,
      m.status,
      m.data_matricula,
      m.numero_matricula,
      t.id AS turma_id,
      t.nome AS turma,
      t.turno,
      t.turma_codigo,
      t.turma_code,
      c.nome AS classe,
      t.ano_letivo AS turma_ano_letivo,
      cu.nome AS curso,
      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
    FROM public.matriculas m
    LEFT JOIN public.turmas t ON t.id = m.turma_id
    LEFT JOIN public.classes c ON c.id = t.classe_id
    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
    WHERE m.aluno_id = p_aluno_id
      AND m.escola_id = p_escola_id
    ORDER BY m.ano_letivo DESC, m.data_matricula DESC NULLS LAST
  ) m;

  SELECT jsonb_build_object(
    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
    'total_em_atraso', COALESCE(SUM(
      CASE
        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
        THEN (m.valor_previsto - m.valor_pago_total)
        ELSE 0
      END
    ), 0),
    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'mes', m.mes_referencia,
      'ano', m.ano_referencia,
      'valor', m.valor_previsto,
      'pago', m.valor_pago_total,
      'status', m.status,
      'vencimento', m.data_vencimento,
      'pago_em', m.data_pagamento_efetiva
    ) ORDER BY m.ano_referencia DESC, m.mes_referencia DESC), '[]'::jsonb)
  )
  INTO v_financeiro
  FROM public.mensalidades m
  WHERE m.escola_id = p_escola_id
    AND (
      m.aluno_id = p_aluno_id
      OR EXISTS (
        SELECT 1
        FROM public.matriculas mat
        WHERE mat.id = m.matricula_id
          AND mat.escola_id = p_escola_id
          AND mat.aluno_id = p_aluno_id
      )
    );

  RETURN jsonb_build_object(
    'perfil', v_aluno,
    'historico', COALESCE(v_matriculas, '[]'::jsonb),
    'matricula_ativa', v_matricula_ativa,
    'ano_letivo_ativo', v_ano_letivo,
    'financeiro', COALESCE(v_financeiro, '{}'::jsonb)
  );
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_aluno_dossier_contextual(p_escola_id uuid, p_aluno_id uuid, p_ano_letivo integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_base jsonb;
  v_matricula jsonb;
  v_matricula_id uuid;
  v_financeiro jsonb;
BEGIN
  v_base := public.get_aluno_dossier(p_escola_id, p_aluno_id);
  IF v_base IS NULL OR p_ano_letivo IS NULL THEN
    RETURN v_base;
  END IF;

  SELECT to_jsonb(selected_matricula.*)
    INTO v_matricula
  FROM (
    SELECT
      m.id,
      m.ano_letivo,
      m.status,
      m.data_matricula,
      m.numero_matricula,
      t.id AS turma_id,
      t.nome AS turma,
      t.turno,
      t.turma_codigo,
      t.turma_code,
      c.nome AS classe,
      t.ano_letivo AS turma_ano_letivo,
      cu.nome AS curso,
      COALESCE(cu.codigo, cu.course_code) AS curso_codigo
    FROM public.matriculas m
    LEFT JOIN public.turmas t ON t.id = m.turma_id
    LEFT JOIN public.classes c ON c.id = t.classe_id
    LEFT JOIN public.cursos cu ON cu.id = t.curso_id
    WHERE m.aluno_id = p_aluno_id
      AND m.escola_id = p_escola_id
      AND m.ano_letivo = p_ano_letivo
    ORDER BY m.data_matricula DESC NULLS LAST, m.created_at DESC NULLS LAST, m.id DESC
    LIMIT 1
  ) selected_matricula;

  v_matricula_id := NULLIF(v_matricula->>'id', '')::uuid;

  SELECT jsonb_build_object(
    'total_previsto', COALESCE(SUM(m.valor_previsto), 0),
    'total_pago', COALESCE(SUM(m.valor_pago_total), 0),
    'total_em_atraso', COALESCE(SUM(
      CASE
        WHEN m.status <> 'pago' AND m.data_vencimento < CURRENT_DATE
        THEN GREATEST(m.valor_previsto - m.valor_pago_total, 0)
        ELSE 0
      END
    ), 0),
    'mensalidades', COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'mes', m.mes_referencia,
      'ano', m.ano_referencia,
      'ano_letivo', m.ano_letivo,
      'valor', m.valor_previsto,
      'pago', m.valor_pago_total,
      'status', m.status,
      'vencimento', m.data_vencimento,
      'pago_em', m.data_pagamento_efetiva
    ) ORDER BY m.ano_referencia ASC, m.mes_referencia ASC, m.id ASC), '[]'::jsonb)
  )
    INTO v_financeiro
  FROM public.mensalidades m
  WHERE m.escola_id = p_escola_id
    AND m.aluno_id = p_aluno_id
    AND (m.status IS NULL OR m.status IN ('pendente', 'pago_parcial'));

  v_base := jsonb_set(v_base, '{matricula_ativa}', COALESCE(v_matricula, 'null'::jsonb), true);
  v_base := jsonb_set(v_base, '{ano_letivo_ativo}', to_jsonb(p_ano_letivo), true);
  v_base := jsonb_set(v_base, '{financeiro}', COALESCE(v_financeiro, '{}'::jsonb), true);

  RETURN v_base;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_aluno_dossier(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_aluno_dossier_contextual(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_aluno_dossier(uuid,uuid),public.get_aluno_dossier_contextual(uuid,uuid,integer) TO authenticated,service_role;
INSERT INTO public.profiles VALUES
 ('00000000-0000-0000-0000-000000000001','secretaria',NULL),
 ('00000000-0000-0000-0000-000000000002','professor',NULL),
 ('00000000-0000-0000-0000-000000000003','aluno',NULL),
 ('00000000-0000-0000-0000-000000000004','secretaria',now()),
 ('00000000-0000-0000-0000-000000000005','super_admin',NULL),
 ('00000000-0000-0000-0000-000000000006','financeiro',NULL),
 ('00000000-0000-0000-0000-000000000007','diretor',NULL);
INSERT INTO public.escola_users VALUES
 ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','secretaria'),
 ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','professor'),
 ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000003','aluno'),
 ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000004','secretaria'),
 ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000006','financeiro'),
 ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000007','diretor');
INSERT INTO public.alunos(id,escola_id,nome,campos_extras,codigo_ativacao) VALUES
 ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010','Synthetic A','{"student_record_v1":{"encarregado_profissao":"Docente"}}','private'),
 ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','Synthetic B','{}','private');
INSERT INTO public.anos_letivos VALUES ('00000000-0000-0000-0000-000000000010',2026,true);
INSERT INTO public.mensalidades(id,escola_id,aluno_id,mes_referencia,ano_referencia,ano_letivo,valor_previsto,valor_pago_total,status,data_vencimento)
 VALUES ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020',1,2026,2026,3000,1000,'pago_parcial',CURRENT_DATE-1);
\ir ../../migration_candidates/student_dossier_privacy_v1.sql
SELECT set_config('request.test.school','00000000-0000-0000-0000-000000000010',false);
SET ROLE authenticated;
DO $$
DECLARE s uuid:='00000000-0000-0000-0000-000000000010'; a uuid:='00000000-0000-0000-0000-000000000020';
 b uuid:='00000000-0000-0000-0000-000000000021'; other_s uuid:='00000000-0000-0000-0000-000000000011'; r jsonb; u text;
BEGIN
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
 r:=public.get_aluno_dossier(s,a);
 IF r#>>'{perfil,nome}' IS DISTINCT FROM 'Synthetic A' OR (r->'perfil')?'campos_extras' OR (r->'perfil')?'codigo_ativacao'
 OR (r#>>'{financeiro,total_em_atraso}')::numeric IS DISTINCT FROM 2000::numeric THEN RAISE EXCEPTION 'BAD_PROFILE_OR_FINANCE'; END IF;
 r:=public.get_aluno_dossier_contextual(s,a,2026);
 IF (r->'perfil')?'campos_extras' OR (r#>>'{financeiro,total_em_atraso}')::numeric IS DISTINCT FROM 2000::numeric THEN RAISE EXCEPTION 'BAD_CONTEXT'; END IF;
 BEGIN PERFORM public.get_aluno_dossier(other_s,b); RAISE EXCEPTION 'FOREIGN_TENANT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_aluno_dossier_contextual(other_s,b,2026); RAISE EXCEPTION 'FOREIGN_CONTEXT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.get_aluno_dossier(s,b) IS NOT NULL THEN RAISE EXCEPTION 'FOREIGN_STUDENT'; END IF;
 FOREACH u IN ARRAY ARRAY['00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000004',''] LOOP
  PERFORM set_config('request.jwt.claim.sub',u,false);
  BEGIN PERFORM public.get_aluno_dossier(s,a); RAISE EXCEPTION 'UNAUTHORIZED_ACTOR'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 FOREACH u IN ARRAY ARRAY['00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007'] LOOP
  PERFORM set_config('request.jwt.claim.sub',u,false);
  IF public.get_aluno_dossier(s,a)#>>'{perfil,nome}' IS DISTINCT FROM 'Synthetic A' THEN RAISE EXCEPTION 'LEGITIMATE_ROLE_LOST'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
 IF public.get_aluno_dossier(other_s,b)#>>'{perfil,nome}' IS DISTINCT FROM 'Synthetic B' THEN RAISE EXCEPTION 'LIVE_SUPER_ADMIN_LOST'; END IF;
END $$;
RESET ROLE;
DELETE FROM public.escola_users WHERE user_id='00000000-0000-0000-0000-000000000001';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
DO $$ BEGIN
 BEGIN PERFORM public.get_aluno_dossier('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000020');
 RAISE EXCEPTION 'REVOKED_MEMBERSHIP'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF has_function_privilege('anon','public.get_aluno_dossier(uuid,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.get_aluno_dossier_contextual(uuid,uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'ANON_RPC_ACCESS'; END IF;
END $$;
SELECT 'STUDENT_DOSSIER_PRIVACY_FIXTURE_PASSED' AS result;
