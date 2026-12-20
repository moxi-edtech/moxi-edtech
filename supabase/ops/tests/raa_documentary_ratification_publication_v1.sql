\set ON_ERROR_STOP on
-- Disposable PG17: deployed helpers plus deliberately reduced schema.
CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA internal;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA internal TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE FUNCTION public.safe_auth_uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION public.current_tenant_escola_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('fixture.school',true),'')::uuid $$;
CREATE TABLE public.escola_users(escola_id uuid,user_id uuid,papel text);
CREATE FUNCTION public.raa_has_exact_school_role(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2)) $$;
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.candidaturas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,matricula_id uuid,status text,dados_candidato jsonb);
CREATE TABLE public.anos_letivos(id uuid PRIMARY KEY,escola_id uuid,ano integer,ativo boolean,data_inicio date DEFAULT CURRENT_DATE-365,data_fim date DEFAULT CURRENT_DATE+365);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid,curriculum_key text);
CREATE TABLE public.classes(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,numero integer,nome text,nivel text);
CREATE TABLE public.disciplinas_catalogo(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.historico_transitado_anos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,classe_id uuid,curso_id uuid,ano_letivo_id uuid,ano_letivo integer);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,disciplina_id uuid,avaliacao_disciplina_id uuid,curso_curriculo_id uuid,ativo boolean);
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,turma_id uuid,session_id uuid,ano_letivo integer,status text,ativo boolean,origem_transicao_matricula_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid,avaliacao_disciplina_id uuid);
CREATE TABLE public.dependencias_academicas_transicao(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,aluno_id uuid,matricula_origem_id uuid NOT NULL,matricula_destino_id uuid,disciplina_id uuid,turma_disciplina_origem_id uuid,status text,raa_decision_origem text,raa_motivo_origem text,resultado_status text,resultado_nota numeric,resultado_motivo text,fonte_resolucao text,exame_sessao_id uuid,resultado_snapshot jsonb,resolvido_em timestamptz,ultima_sincronizacao_em timestamptz,updated_at timestamptz,updated_by uuid,UNIQUE(escola_id,matricula_origem_id,disciplina_id));
CREATE TABLE public.dependencias_academicas_transicao_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,dependencia_id uuid,status_anterior text,status_novo text,fonte text,actor_id uuid,resultado_snapshot jsonb);
CREATE TABLE public.exame_sessoes(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,ano_letivo_id uuid,estado text,tipo text,updated_at timestamptz DEFAULT now(),updated_by uuid,data_inicio date NOT NULL DEFAULT CURRENT_DATE-1,modalidade text DEFAULT 'simples',data_fim date DEFAULT CURRENT_DATE+1,observacoes text,created_by uuid);
CREATE TABLE public.exame_componentes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,exame_sessao_id uuid,peso numeric,nota_max numeric,codigo text DEFAULT 'escrita');
CREATE TABLE public.exame_resultados(id uuid PRIMARY KEY,escola_id uuid,exame_sessao_id uuid,exame_componente_id uuid,matricula_id uuid NOT NULL,aluno_id uuid,turma_disciplina_id uuid,estado text,nota numeric,lancado_por uuid,UNIQUE(exame_sessao_id,exame_componente_id,matricula_id,turma_disciplina_id),observacao text,lancado_em timestamptz,updated_at timestamptz,updated_by uuid);
CREATE TABLE storage.buckets(id text PRIMARY KEY, allowed_mime_types text[]);
INSERT INTO storage.buckets VALUES ('archive-retention',ARRAY['application/pdf','application/zip','image/png','image/jpeg']);
CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text,name text,version text,metadata jsonb,is_delete_marker boolean DEFAULT false,user_metadata jsonb);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exame_sessoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exame_componentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exame_resultados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dependencias_academicas_transicao ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.exame_sessoes,public.exame_componentes,public.exame_resultados TO authenticated;
CREATE POLICY broad_sessions ON public.exame_sessoes FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE POLICY broad_components ON public.exame_componentes FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE POLICY broad_results ON public.exame_resultados FOR ALL TO authenticated USING(true) WITH CHECK(true);
CREATE TABLE public.fixture_percurso(matricula_id uuid,disciplina_id uuid,nota numeric);
CREATE FUNCTION public.raa_nota_percurso_atual(uuid,uuid,uuid) RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT nota FROM public.fixture_percurso WHERE matricula_id=$2 AND disciplina_id=$3 $$;
CREATE FUNCTION public.resolve_regime_academico(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"escala":"quantitativa_secundario","eh_classe_exame":false}'::jsonb $$;
CREATE FUNCTION public.sync_dependencias_academicas_transicao(uuid,uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok":true}'::jsonb $$;
CREATE OR REPLACE FUNCTION public.assert_raa_exame_sessao_components()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_codes text[];
BEGIN
  IF NEW.estado IN ('aberta', 'publicada', 'encerrada') THEN
    SELECT array_agg(ec.codigo ORDER BY ec.codigo)
      INTO v_codes
      FROM public.exame_componentes ec
     WHERE ec.exame_sessao_id = NEW.id;

    IF NEW.modalidade = 'escrita_oral' AND v_codes IS DISTINCT FROM ARRAY['escrita', 'oral']::text[] THEN
      RAISE EXCEPTION 'Sessão escrita+oral exige exatamente os componentes escrita e oral.' USING ERRCODE = '22023';
    ELSIF NEW.modalidade = 'oral_pratica' AND v_codes IS DISTINCT FROM ARRAY['oral', 'pratica']::text[] THEN
      RAISE EXCEPTION 'Sessão oral+prática exige exatamente os componentes oral e prática.' USING ERRCODE = '22023';
    ELSIF NEW.modalidade = 'simples' AND coalesce(array_length(v_codes, 1), 0) <> 1 THEN
      RAISE EXCEPTION 'Sessão simples exige exatamente um componente.' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.log_dependencia_academica_transicao_evento()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT'
     OR OLD.status IS DISTINCT FROM NEW.status
     OR OLD.exame_sessao_id IS DISTINCT FROM NEW.exame_sessao_id THEN
    INSERT INTO public.dependencias_academicas_transicao_eventos (
      escola_id,
      dependencia_id,
      status_anterior,
      status_novo,
      fonte,
      actor_id,
      resultado_snapshot
    ) VALUES (
      NEW.escola_id,
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
      NEW.status,
      NEW.fonte_resolucao,
      public.safe_auth_uid(),
      NEW.resultado_snapshot
    );
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.raa_lock_exam_session(p_escola_id uuid, p_sessao_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE state text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
   AND eu.papel::text IN ('professor','secretaria','admin_secretaria','secretaria_financeiro','admin','admin_escola','staff_admin','diretor'))
   AND NOT (auth.uid() IS NULL AND coalesce(current_setting('role',true),'') IN ('service_role','none')) THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT estado INTO state FROM public.exame_sessoes WHERE escola_id=p_escola_id AND id=p_sessao_id FOR SHARE;
 RETURN state;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.resolve_regime_academico_atributos(p_nivel_ensino text, p_classe_num integer, p_ano_numero integer, p_modulo_numero integer, p_nome text DEFAULT NULL::text, p_nivel_legado text DEFAULT NULL::text, p_curriculum_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nivel text := lower(trim(coalesce(p_nivel_ensino, p_nivel_legado, '')));
  v_classe integer := p_classe_num;
  v_ano integer := p_ano_numero;
  v_modulo integer := p_modulo_numero;
  v_texto text := lower(coalesce(p_nome, '') || ' ' || coalesce(p_curriculum_key, ''));
  v_eh_exame boolean := false;
  v_codigo text := 'transicao';
  v_formula jsonb := jsonb_build_object(
    'tipo', 'transicao',
    'mfd', '(MT1 + MT2 + MT3) / 3',
    'peso_percurso', 1.0,
    'peso_exame', 0.0
  );
  v_exames jsonb := '[]'::jsonb;
BEGIN
  IF v_nivel = '' THEN
    v_nivel := CASE
      WHEN v_texto ~ '(eja|adult)' THEN 'eja'
      WHEN coalesce(v_classe, 0) BETWEEN 1 AND 6 THEN 'primario'
      ELSE 'secundario'
    END;
  END IF;

  -- Legados que ainda não têm os campos normalizados.
  IF v_classe IS NULL AND v_texto ~ '(^|[^0-9])([0-9]{1,2})[ºªa]? *classe' THEN
    v_classe := substring(v_texto from '([0-9]{1,2})[ºªa]? *classe')::integer;
  END IF;
  IF v_ano IS NULL AND v_texto ~ '([0-9]{1,2})[ºªa]? *ano' THEN
    v_ano := substring(v_texto from '([0-9]{1,2})[ºªa]? *ano')::integer;
  END IF;
  IF v_modulo IS NULL AND v_texto ~ 'm[oó]dulo *([0-9]{1,2})' THEN
    v_modulo := substring(v_texto from 'm[oó]dulo *([0-9]{1,2})')::integer;
  END IF;

  IF (v_nivel = 'primario' AND v_classe = 6)
     OR (v_nivel = 'secundario' AND v_classe IN (9, 12))
     OR (v_nivel = 'eja' AND (v_modulo = 3 OR v_ano = 2)) THEN
    v_eh_exame := true;
  END IF;

  IF v_nivel = 'primario' AND v_classe = 6 THEN
    v_codigo := '6_classe';
  ELSIF v_nivel = 'secundario' AND v_classe = 9 THEN
    v_codigo := '9_classe';
  ELSIF v_nivel = 'secundario' AND v_classe = 12 THEN
    v_codigo := '12_classe';
  ELSIF v_nivel = 'eja' AND v_modulo = 3 THEN
    v_codigo := 'modulo_3_eja';
  ELSIF v_nivel = 'eja' AND v_ano = 2 THEN
    v_codigo := '2_ano_eja';
  END IF;

  IF v_eh_exame THEN
    v_exames := jsonb_build_array('exame_nacional', 'recurso', 'extraordinario', 'melhoria_nota');
    v_formula := CASE
      WHEN v_codigo = '12_classe' THEN jsonb_build_object(
        'tipo', 'exame_nacional',
        'mfd_combinado', '0.5 * MT3 + 0.5 * MENC',
        'mfd_simples', '0.5 * MT3 + 0.5 * NEN',
        'mfd_sem_exame_nacional', '(MT1 + MT2 + MACT3) / 3',
        'peso_percurso', 0.5,
        'peso_exame', 0.5
      )
      ELSE jsonb_build_object(
        'tipo', 'exame_nacional',
        'mfd_combinado', '0.6 * MT3 + 0.4 * MENC',
        'mfd_simples', '0.6 * MT3 + 0.4 * NEN',
        'mfd_sem_exame_nacional', '(MT1 + MT2 + MACT3) / 3',
        'peso_percurso', 0.6,
        'peso_exame', 0.4
      )
    END;
  END IF;

  RETURN jsonb_build_object(
    'eh_classe_exame', v_eh_exame,
    'codigo_regime', v_codigo,
    'nivel_ensino', v_nivel,
    'classe_num', v_classe,
    'ano_numero', v_ano,
    'modulo_numero', v_modulo,
    'tipo_exame_nacional', CASE WHEN v_eh_exame THEN 'certificativo' ELSE NULL END,
    'escala', CASE WHEN v_nivel = 'primario' THEN 'quantitativa_primario' ELSE 'quantitativa_secundario' END,
    'formula_mfd', v_formula,
    'exames_aplicaveis', v_exames
  );
END;
$function$
;
\ir ../../migration_candidates/raa_documentary_evidence_boundary_v1.sql
\ir ../../migration_candidates/raa_exam_target_isolation_v1.sql
\ir ../../migration_candidates/raa_documentary_ratification_publication_v1.sql
CREATE TRIGGER raa_exam_context BEFORE INSERT OR UPDATE ON public.exame_resultados FOR EACH ROW EXECUTE FUNCTION public.raa_assert_exam_result_context_v2();
CREATE TRIGGER raa_result_sync AFTER INSERT OR UPDATE ON public.exame_resultados FOR EACH ROW EXECUTE FUNCTION public.trigger_sync_dependencias_exame_resultado();
CREATE TRIGGER raa_session_sync AFTER UPDATE OF estado ON public.exame_sessoes FOR EACH ROW EXECUTE FUNCTION public.trigger_sync_dependencias_exame_sessao();
CREATE CONSTRAINT TRIGGER raa_components AFTER INSERT OR UPDATE OF estado,modalidade ON public.exame_sessoes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_raa_exame_sessao_components();
CREATE TRIGGER raa_dependency_events AFTER INSERT OR UPDATE OF status,exame_sessao_id ON public.dependencias_academicas_transicao FOR EACH ROW EXECUTE FUNCTION public.log_dependencia_academica_transicao_evento();
-- Fixed synthetic identifiers; use the same session-local actor throughout.
SELECT set_config('fixture.school','00000000-0000-4000-8000-000000000010',false),set_config('fixture.actor','00000000-0000-4000-8000-000000000011',false);
INSERT INTO public.escola_users VALUES ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000011','diretor');
INSERT INTO public.alunos VALUES ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000010');
INSERT INTO public.anos_letivos VALUES ('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000010',2025,false),('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000010',2026,true);
INSERT INTO public.cursos VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000010','esg_ciclo1');
INSERT INTO public.classes VALUES ('00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000041',8,'8.ª Classe',NULL);
INSERT INTO public.disciplinas_catalogo VALUES ('00000000-0000-4000-8000-000000000050','00000000-0000-4000-8000-000000000010');
INSERT INTO public.historico_transitado_anos VALUES ('00000000-0000-4000-8000-000000000060','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000030',2025);
INSERT INTO public.curso_curriculos VALUES ('00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000030','published');
INSERT INTO public.curso_matriz VALUES ('00000000-0000-4000-8000-000000000043','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000040','00000000-0000-4000-8000-000000000050',NULL,'00000000-0000-4000-8000-000000000042',true);
INSERT INTO public.matriculas VALUES ('00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000031',2026,'ativo',true,NULL);
INSERT INTO public.turma_disciplinas VALUES ('00000000-0000-4000-8000-000000000082','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000043',NULL);
INSERT INTO public.fixture_percurso VALUES ('00000000-0000-4000-8000-000000000080','00000000-0000-4000-8000-000000000050',8);
INSERT INTO storage.objects VALUES ('00000000-0000-4000-8000-000000000070','archive-retention','00000000-0000-4000-8000-000000000010/raa-evidence/v1/00000000-0000-4000-8000-000000000020/00000000-0000-4000-8000-000000000060/00000000-0000-4000-8000-000000000050/'||repeat('a',64),'v1','{"mimetype":"application/pdf"}',false);
INSERT INTO public.candidaturas VALUES('00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000080','matriculado','{"documentos":{"notas":"00000000-0000-4000-8000-000000000010/00000000-0000-4000-8000-000000000071/certificado.pdf"}}');
UPDATE storage.objects SET user_metadata=jsonb_build_object('raa_source_candidatura_id','00000000-0000-4000-8000-000000000071','raa_source_path','00000000-0000-4000-8000-000000000010/00000000-0000-4000-8000-000000000071/certificado.pdf','raa_sha256',repeat('a',64));
DO $$ BEGIN
 BEGIN
 PERFORM public.raa_documentary_balcao_v1('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000080','conferir_documento_dependencia','{}',gen_random_uuid());
 RAISE EXCEPTION 'gateway activated prematurely';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_DOCUMENTARY_NOT_ENABLED%' THEN RAISE; END IF; END;
END $$;
BEGIN;
-- Only in this disposable, rolled-back transaction: remove the candidate gates.
ALTER TABLE public.dependencias_academicas_transicao DROP CONSTRAINT raa_documentary_dependency_activation_gate_v1;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_external_exam_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; actor uuid:='00000000-0000-4000-8000-000000000011'; a uuid:='00000000-0000-4000-8000-000000000020'; h uuid:='00000000-0000-4000-8000-000000000060'; d uuid:='00000000-0000-4000-8000-000000000050'; o uuid:='00000000-0000-4000-8000-000000000070'; m uuid:='00000000-0000-4000-8000-000000000080'; s uuid:='00000000-0000-4000-8000-000000000090'; c uuid:='00000000-0000-4000-8000-000000000091'; rs uuid:='00000000-0000-4000-8000-000000000092'; dep uuid; reused uuid; result jsonb;
BEGIN
 dep:=internal.raa_ratify_documentary_dependency_v1(e,a,h,d,m,o,'v1',repeat('a',64),'Escola externa','Certificado 001','Conferência documental da negativa');
 reused:=internal.raa_ratify_documentary_dependency_v1(e,a,h,d,m,o,'v1',repeat('a',64),'Escola externa','Certificado 001','Conferência documental da negativa');
 IF reused IS DISTINCT FROM dep OR (SELECT count(*) FROM public.dependencias_academicas_transicao)<>1 THEN RAISE EXCEPTION 'ratification not idempotent'; END IF;
 BEGIN
 PERFORM internal.raa_ratify_documentary_dependency_v1(e,a,h,d,m,o,'v1',repeat('a',64),'Escola externa','Certificado 002','Conferência documental da negativa');
 RAISE EXCEPTION 'conflicting evidence accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%CONFLICT_REVIEW%' THEN RAISE; END IF; END;
 BEGIN UPDATE public.dependencias_academicas_transicao SET origem_documental='{}' WHERE id=dep; RAISE EXCEPTION 'origin mutated'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO public.exame_sessoes(id,escola_id,turma_id,ano_letivo_id,estado,tipo,dependencia_id) VALUES(s,e,NULL,'00000000-0000-4000-8000-000000000031','aberta','extraordinario',dep);
 INSERT INTO public.exame_componentes(id,escola_id,exame_sessao_id,peso,nota_max) VALUES(c,e,s,1,20);
 UPDATE public.dependencias_academicas_transicao SET exame_sessao_id=s,status='em_recurso' WHERE id=dep;
 BEGIN PERFORM internal.raa_commit_documentary_exam_v1(e,dep,s,'publicar'); RAISE EXCEPTION 'empty exam published'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%COMPONENTS_NOT_VALIDATED%' THEN RAISE; END IF; END;
 INSERT INTO public.exame_resultados(id,escola_id,exame_sessao_id,exame_componente_id,matricula_id,aluno_id,turma_disciplina_id,estado,nota,lancado_por,dependencia_id) VALUES(rs,e,s,c,m,a,NULL,'submetido',15,actor,dep);
 BEGIN PERFORM internal.raa_commit_documentary_exam_v1(e,dep,s,'publicar'); RAISE EXCEPTION 'unvalidated exam published'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%COMPONENTS_NOT_VALIDATED%' THEN RAISE; END IF; END;
 UPDATE public.exame_resultados SET estado='validado' WHERE id=rs;
 -- A changed archive version must abort the whole publication, including session state.
 UPDATE storage.objects SET version='changed' WHERE id=o;
 BEGIN
  PERFORM internal.raa_commit_documentary_exam_v1(e,dep,s,'publicar');
  RAISE EXCEPTION 'changed archive published';
 EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%RAA_EVIDENCE_ARCHIVE_MISMATCH%' THEN RAISE; END IF; END;
 IF (SELECT estado FROM public.exame_sessoes WHERE id=s)<>'aberta' THEN RAISE EXCEPTION 'partial publication'; END IF;
 UPDATE storage.objects SET version='v1' WHERE id=o;
 result:=internal.raa_commit_documentary_exam_v1(e,dep,s,'publicar');
 IF result->>'status'<>'aprovado' OR (result->>'nota')::numeric<>15 OR (SELECT status FROM public.dependencias_academicas_transicao WHERE id=dep)<>'resolvida_aprovada' THEN RAISE EXCEPTION 'publication mismatch %',result; END IF;
 IF (internal.klasse_raw_resolve_estado_resultado_academico_base(m,d)->>'nota')::numeric IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'curricular grade contaminated'; END IF;
 IF (SELECT count(*) FROM public.dependencias_academicas_transicao_eventos WHERE dependencia_id=dep)<>3 THEN RAISE EXCEPTION 'missing audit events'; END IF;
 result:=internal.raa_commit_documentary_exam_v1(e,dep,s,'publicar');
 IF (SELECT count(*) FROM public.dependencias_academicas_transicao_eventos WHERE dependencia_id=dep)<>3 THEN RAISE EXCEPTION 'retry duplicated event'; END IF;
 -- Regular session on the same enrollment remains independent.
 INSERT INTO public.exame_sessoes(id,escola_id,turma_id,ano_letivo_id,estado,tipo)
 VALUES('00000000-0000-4000-8000-000000000093',e,'00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000031','aberta','extraordinario');
 INSERT INTO public.exame_componentes(id,escola_id,exame_sessao_id,peso,nota_max)
 VALUES('00000000-0000-4000-8000-000000000094',e,'00000000-0000-4000-8000-000000000093',1,20);
 INSERT INTO public.exame_resultados(id,escola_id,exame_sessao_id,exame_componente_id,matricula_id,aluno_id,turma_disciplina_id,estado,nota,lancado_por)
 VALUES('00000000-0000-4000-8000-000000000095',e,'00000000-0000-4000-8000-000000000093','00000000-0000-4000-8000-000000000094',m,a,'00000000-0000-4000-8000-000000000082','submetido',12,actor);
 UPDATE public.exame_sessoes SET estado='publicada' WHERE id='00000000-0000-4000-8000-000000000093';
 IF (internal.klasse_raw_resolve_estado_resultado_academico_base(m,d)->>'nota')::numeric IS DISTINCT FROM 12
 OR (SELECT resultado_nota FROM public.dependencias_academicas_transicao WHERE id=dep) IS DISTINCT FROM 15 THEN RAISE EXCEPTION 'regular/extern coexistence failed'; END IF;
 result:=internal.raa_commit_documentary_exam_v1(e,dep,s,'cancelar');
 IF result->>'status'<>'pendente_dados' OR (SELECT resultado_nota FROM public.dependencias_academicas_transicao WHERE id=dep) IS NOT NULL THEN RAISE EXCEPTION 'cancel did not reopen dependency'; END IF;
 IF (internal.klasse_raw_resolve_estado_resultado_academico_base(m,d)->>'nota')::numeric IS DISTINCT FROM 12 THEN RAISE EXCEPTION 'cancellation contaminated current grade'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.exame_sessoes)<>1 OR (SELECT count(*) FROM public.exame_componentes)<>1 OR (SELECT count(*) FROM public.exame_resultados)<>1 THEN RAISE EXCEPTION 'documentary exam leaked via regular reader'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'RAA_DOCUMENTARY_RATIFICATION_PUBLICATION_FIXTURE_PASSED' AS marker;

-- Exercise the authenticated gateway in a new rolled-back transaction.
BEGIN;
ALTER TABLE public.dependencias_academicas_transicao DROP CONSTRAINT raa_documentary_dependency_activation_gate_v1;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_external_exam_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; m uuid:='00000000-0000-4000-8000-000000000080'; p jsonb; payload jsonb; r jsonb; dep uuid; s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); c uuid; res uuid:=gen_random_uuid(); reason text:='Conferência formal do resultado académico'; k uuid:=gen_random_uuid();
BEGIN
 p:=jsonb_build_object('candidatura_id','00000000-0000-4000-8000-000000000071','historico_id','00000000-0000-4000-8000-000000000060','disciplina_id','00000000-0000-4000-8000-000000000050','expected_sha256',repeat('a',64),'escola_origem','Escola de origem','referencia_documental','Certificado 001','motivo',reason,'object_id','00000000-0000-4000-8000-000000000070','version','v1');
 SET LOCAL ROLE authenticated;
 r:=public.raa_documentary_balcao_v1(e,m,'conferir_documento_dependencia',p,k);
 IF r->>'aluno_id' IS DISTINCT FROM '00000000-0000-4000-8000-000000000020' THEN RAISE EXCEPTION 'review scope mismatch'; END IF;
 r:=public.raa_documentary_balcao_v1(e,m,'arquivo_dependencia_metadata',p,k);
 IF r->>'version' IS DISTINCT FROM 'v1' THEN RAISE EXCEPTION 'archive metadata mismatch'; END IF;
 r:=public.raa_documentary_balcao_v1(e,m,'ratificar_dependencia_documental',p,k); dep:=(r->>'dependencia_id')::uuid;
 payload:=jsonb_build_object('dependencia_id',dep,'motivo',reason,'modalidade','simples','data_inicio',CURRENT_DATE-1,'data_fim',CURRENT_DATE,'componentes',jsonb_build_array(jsonb_build_object('codigo','escrita','peso',1)));
 r:=public.raa_documentary_balcao_v1(e,m,'abrir_exame_dependencia',payload,s1);
 r:=public.raa_documentary_balcao_v1(e,m,'abrir_exame_dependencia',payload,s1);
 IF r->>'reused' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'session retry not idempotent'; END IF;
 RESET ROLE;
 SELECT id INTO c FROM public.exame_componentes WHERE exame_sessao_id=s1;
 SET LOCAL ROLE authenticated;
 r:=public.raa_documentary_balcao_v1(e,m,'lancar_exame_dependencia',jsonb_build_object('dependencia_id',dep,'motivo',reason,'sessao_id',s1,'componente_id',c,'nota',8),res);
 r:=public.raa_documentary_balcao_v1(e,m,'validar_exame_dependencia',jsonb_build_object('dependencia_id',dep,'motivo',reason,'sessao_id',s1,'resultado_id',res),gen_random_uuid());
 r:=public.raa_documentary_balcao_v1(e,m,'publicar_exame_dependencia',jsonb_build_object('dependencia_id',dep,'motivo',reason,'sessao_id',s1),gen_random_uuid());
 IF r#>>'{resultado,status}' IS DISTINCT FROM 'reprovado' THEN RAISE EXCEPTION 'first negative not published %',r; END IF;
 r:=public.raa_documentary_balcao_v1(e,m,'abrir_exame_dependencia',payload,s2);
 BEGIN PERFORM public.raa_documentary_balcao_v1(e,m,'publicar_exame_dependencia',jsonb_build_object('dependencia_id',dep,'motivo',reason,'sessao_id',s1),gen_random_uuid()); RAISE EXCEPTION 'old attempt overwrote current'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%ATTEMPT_NOT_CURRENT%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.raa_documentary_balcao_v1(e,m,'revogar_dependencia_documental',jsonb_build_object('dependencia_id',dep,'motivo',reason),gen_random_uuid()); RAISE EXCEPTION 'published history revoked'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%FORMAL_CORRECTION_REQUIRED%' THEN RAISE; END IF; END;
 RESET ROLE;
 IF (SELECT count(*) FROM public.exame_sessoes WHERE dependencia_id=dep)<>2 OR (SELECT nota FROM public.exame_resultados WHERE id=res) IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'reexam destroyed previous attempt'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'RAA_DOCUMENTARY_BALCAO_GATEWAY_FIXTURE_PASSED' AS marker;

-- Revocation before any official outcome: preserve evidence and prohibit later writes.
BEGIN;
ALTER TABLE public.dependencias_academicas_transicao DROP CONSTRAINT raa_documentary_dependency_activation_gate_v1;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_external_exam_activation_gate_v1;
DO $$
DECLARE e uuid:='00000000-0000-4000-8000-000000000010'; m uuid:='00000000-0000-4000-8000-000000000080'; p jsonb; dep uuid; r jsonb; k uuid:=gen_random_uuid(); reason text:='Revogação por documento inconsistente';
BEGIN
 p:=jsonb_build_object('candidatura_id','00000000-0000-4000-8000-000000000071','historico_id','00000000-0000-4000-8000-000000000060','disciplina_id','00000000-0000-4000-8000-000000000050','expected_sha256',repeat('a',64),'escola_origem','Escola de origem','referencia_documental','Certificado 001','motivo','Conferência formal do resultado académico','object_id','00000000-0000-4000-8000-000000000070','version','v1');
 -- Technical regime is deliberately blocked until its specific rules are proven.
 UPDATE public.cursos SET curriculum_key='tec_saude_analises';
 BEGIN PERFORM public.raa_documentary_balcao_v1(e,m,'ratificar_dependencia_documental',p,k); RAISE EXCEPTION 'unverified technical regime accepted'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%REGIME_UNSUPPORTED%' THEN RAISE; END IF; END;
 UPDATE public.cursos SET curriculum_key='esg_ciclo1';
 SET LOCAL ROLE authenticated;
 r:=public.raa_documentary_balcao_v1(e,m,'ratificar_dependencia_documental',p,k); dep:=(r->>'dependencia_id')::uuid;
 r:=public.raa_documentary_balcao_v1(e,m,'revogar_dependencia_documental',jsonb_build_object('dependencia_id',dep,'motivo',reason),k);
 r:=public.raa_documentary_balcao_v1(e,m,'revogar_dependencia_documental',jsonb_build_object('dependencia_id',dep,'motivo',reason),k);
 IF r->>'status' IS DISTINCT FROM 'cancelada' THEN RAISE EXCEPTION 'revocation retry failed'; END IF;
 BEGIN PERFORM public.raa_documentary_balcao_v1(e,m,'ratificar_dependencia_documental',p,k); RAISE EXCEPTION 'revoked evidence resurrected'; EXCEPTION WHEN check_violation THEN IF SQLERRM NOT LIKE '%CONFLICT_REVIEW%' THEN RAISE; END IF; END;
 RESET ROLE;
 IF (SELECT status FROM public.dependencias_academicas_transicao WHERE id=dep) IS DISTINCT FROM 'cancelada'
 OR (SELECT origem_documental->>'sha256' FROM public.dependencias_academicas_transicao WHERE id=dep) IS DISTINCT FROM repeat('a',64)
 THEN RAISE EXCEPTION 'revocation destroyed origin'; END IF;
END $$;
ROLLBACK;
SELECT 'RAA_DOCUMENTARY_REVOCATION_AND_REGIME_GATE_PASSED' AS marker;

