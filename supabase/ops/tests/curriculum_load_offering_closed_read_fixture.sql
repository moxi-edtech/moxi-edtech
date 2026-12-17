-- Synthetic-only fixture, imported inside the rollback transaction of
-- curriculum_load_offering_rebind_assertions.sql. The exact installed views
-- below are read-only catalog extracts; authorization/RLS is a fixture double.
CREATE TABLE public.matriculas(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,ano_letivo integer,session_id uuid,turma_id uuid,origem_transicao_matricula_id uuid,status text,ativo boolean,motivo_fecho text,data_fecho timestamptz);
CREATE TABLE public.historico_anos(id uuid PRIMARY KEY,escola_id uuid,aluno_id uuid,ano_letivo integer,ano_letivo_id uuid,matricula_id uuid,resultado_final text,snapshot_status text);
CREATE TABLE public.historico_snapshot_locks(id uuid PRIMARY KEY,escola_id uuid,matricula_id uuid,historico_ano_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.alunos(id uuid PRIMARY KEY,escola_id uuid,profile_id uuid);
CREATE OR REPLACE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
GRANT SELECT ON public.matriculas,public.historico_anos,public.historico_snapshot_locks,public.alunos TO authenticated;
DO $fixture$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['matriculas','historico_anos','historico_snapshot_locks','alunos'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY closed_read_fixture ON public.%I FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id())',t);
 END LOOP;
END $fixture$;
CREATE VIEW public.v_student_lifecycle_ssot_v1 WITH (security_invoker=true) AS
SELECT m.id AS matricula_id,
    m.escola_id,
    m.aluno_id,
    m.ano_letivo,
    m.session_id AS ano_letivo_id,
    m.turma_id,
    m.origem_transicao_matricula_id,
    m.status AS status_persistido,
    m.ativo AS ativo_persistido,
    m.motivo_fecho,
    m.data_fecho,
        CASE
            WHEN m.status = 'ativo'::text AND m.ativo THEN 'ativa'::text
            WHEN m.status = 'pendente'::text AND NOT m.ativo THEN 'pendente'::text
            WHEN (m.status = ANY (ARRAY['concluido'::text, 'reprovado'::text, 'reprovado_por_faltas'::text, 'transferido'::text, 'inativo'::text, 'trancado'::text])) AND NOT m.ativo THEN 'encerrada'::text
            WHEN (m.status = ANY (ARRAY['anulado'::text, 'desistente'::text, 'cancelado'::text])) AND NOT m.ativo THEN 'cancelada'::text
            ELSE 'revisao'::text
        END AS estado_operacional,
    h.id AS historico_id,
    h.resultado_final AS resultado_registrado,
    h.snapshot_status,
        CASE
            WHEN h.snapshot_status = 'fechado'::text AND (EXISTS ( SELECT 1
               FROM historico_snapshot_locks sl
              WHERE sl.historico_ano_id = h.id AND sl.matricula_id = m.id AND sl.escola_id = m.escola_id AND sl.status = 'fechado'::text)) THEN h.resultado_final
            ELSE NULL::text
        END AS resultado_oficial
   FROM matriculas m
     LEFT JOIN historico_anos h ON h.matricula_id = m.id AND h.escola_id = m.escola_id AND h.aluno_id = m.aluno_id AND h.ano_letivo = m.ano_letivo
  WHERE (CURRENT_USER = ANY (ARRAY['service_role'::name, 'postgres'::name])) OR is_super_admin() OR user_has_role_in_school(m.escola_id, ARRAY['secretaria'::text, 'secretaria_financeiro'::text, 'admin_financeiro'::text, 'admin'::text, 'admin_escola'::text, 'staff_admin'::text]) OR (EXISTS ( SELECT 1
           FROM alunos a
          WHERE a.id = m.aluno_id AND a.escola_id = m.escola_id AND a.profile_id = auth.uid()));

CREATE VIEW public.v_student_lifecycle_status_v2 WITH (security_invoker=true) AS
WITH scoped AS (
         SELECT base.matricula_id,
            base.escola_id,
            base.aluno_id,
            base.ano_letivo,
            base.ano_letivo_id,
            base.turma_id,
            base.origem_transicao_matricula_id,
            base.status_persistido,
            base.ativo_persistido,
            base.motivo_fecho,
            base.data_fecho,
            base.estado_operacional,
            base.historico_id,
            base.resultado_registrado,
            base.snapshot_status,
            base.resultado_oficial,
            (EXISTS ( SELECT 1
                   FROM anos_letivos a
                  WHERE a.escola_id = base.escola_id AND a.ativo IS TRUE AND base.ano_letivo IS NOT NULL AND a.ano > base.ano_letivo)) AS ano_superado_pelo_ativo,
            (EXISTS ( SELECT 1
                   FROM matriculas seguinte
                  WHERE seguinte.escola_id = base.escola_id AND seguinte.aluno_id = base.aluno_id AND base.ano_letivo IS NOT NULL AND seguinte.ano_letivo > base.ano_letivo)) AS possui_matricula_posterior
           FROM v_student_lifecycle_ssot_v1 base
        ), classified AS (
         SELECT scoped.matricula_id,
            scoped.escola_id,
            scoped.aluno_id,
            scoped.ano_letivo,
            scoped.ano_letivo_id,
            scoped.turma_id,
            scoped.origem_transicao_matricula_id,
            scoped.status_persistido,
            scoped.ativo_persistido,
            scoped.motivo_fecho,
            scoped.data_fecho,
            scoped.estado_operacional,
            scoped.historico_id,
            scoped.resultado_registrado,
            scoped.snapshot_status,
            scoped.resultado_oficial,
            scoped.ano_superado_pelo_ativo,
            scoped.possui_matricula_posterior,
                CASE
                    WHEN scoped.ano_letivo IS NULL THEN 'revisao_integridade'::text
                    WHEN scoped.status_persistido = 'rascunho'::text AND scoped.ativo_persistido IS FALSE THEN 'rascunho'::text
                    WHEN scoped.estado_operacional = 'revisao'::text THEN 'revisao_integridade'::text
                    WHEN scoped.estado_operacional = 'pendente'::text AND (scoped.ano_superado_pelo_ativo OR scoped.possui_matricula_posterior) THEN 'regularizacao_historica'::text
                    WHEN scoped.estado_operacional = 'pendente'::text THEN 'aguarda_confirmacao'::text
                    WHEN scoped.estado_operacional = 'ativa'::text THEN 'matriculado'::text
                    WHEN scoped.status_persistido = 'transferido'::text THEN 'transferido'::text
                    WHEN scoped.status_persistido = 'trancado'::text THEN 'trancado'::text
                    WHEN scoped.status_persistido = 'desistente'::text THEN 'desistente'::text
                    WHEN scoped.status_persistido = 'anulado'::text THEN 'anulado'::text
                    WHEN scoped.status_persistido = 'inativo'::text THEN 'revisao_integridade'::text
                    WHEN scoped.estado_operacional = 'encerrada'::text THEN 'ano_encerrado'::text
                    ELSE 'revisao_integridade'::text
                END AS situacao_contextual,
                CASE
                    WHEN scoped.resultado_oficial = ANY (ARRAY['aprovado'::text, 'reprovado'::text, 'concluido'::text]) THEN 'homologado'::text
                    WHEN scoped.resultado_registrado IS NOT NULL AND btrim(scoped.resultado_registrado) <> ''::text THEN 'registado_nao_homologado'::text
                    ELSE 'sem_resultado_oficial'::text
                END AS situacao_resultado
           FROM scoped
        )
 SELECT matricula_id,
    escola_id,
    aluno_id,
    ano_letivo,
    ano_letivo_id,
    turma_id,
    origem_transicao_matricula_id,
    status_persistido,
    ativo_persistido,
    motivo_fecho,
    data_fecho,
    estado_operacional,
    historico_id,
    resultado_registrado,
    snapshot_status,
    resultado_oficial,
    ano_superado_pelo_ativo,
    possui_matricula_posterior,
    situacao_contextual,
    situacao_resultado,
        CASE situacao_contextual
            WHEN 'regularizacao_historica'::text THEN 'conciliar_historico'::text
            WHEN 'aguarda_confirmacao'::text THEN 'confirmar_matricula'::text
            WHEN 'rascunho'::text THEN 'completar_matricula'::text
            WHEN 'matriculado'::text THEN 'acompanhar_ano'::text
            WHEN 'ano_encerrado'::text THEN
            CASE
                WHEN situacao_resultado = 'homologado'::text THEN 'consultar_historico'::text
                ELSE 'homologar_resultado'::text
            END
            WHEN 'revisao_integridade'::text THEN 'rever_integridade'::text
            ELSE 'consultar_movimento'::text
        END AS acao_contextual
   FROM classified;
GRANT SELECT ON public.v_student_lifecycle_ssot_v1,public.v_student_lifecycle_status_v2 TO authenticated;
INSERT INTO public.escola_users VALUES(batch_id(1),batch_id(980),'admin'),(batch_id(2),batch_id(981),'admin');
INSERT INTO public.matriculas(id,escola_id,aluno_id,ano_letivo,session_id,turma_id,status,ativo)
SELECT batch_id(v.id),batch_id(v.school),batch_id(v.id+20),2026,batch_id(31),
 (SELECT turma_id FROM public.turma_disciplinas WHERE id=batch_id(703)),v.status,v.ativo
FROM (VALUES (982,1,'concluido',false),(983,1,'concluido',false),(984,1,'ativo',true),(985,1,'concluido',false),(986,2,'concluido',false)) v(id,school,status,ativo);
INSERT INTO public.historico_anos
SELECT batch_id(v.id+30),m.escola_id,m.aluno_id,m.ano_letivo,m.session_id,m.id,v.result,v.snapshot
FROM public.matriculas m JOIN (VALUES(982,'aprovado','fechado'),(983,'reprovado','fechado'),(984,'aprovado','aberto'),(985,'aprovado','fechado'),(986,'aprovado','fechado')) v(id,result,snapshot) ON m.id=batch_id(v.id);
INSERT INTO public.historico_snapshot_locks
SELECT batch_id(v+40),h.escola_id,h.matricula_id,h.id,h.ano_letivo_id,'fechado'
FROM unnest(ARRAY[982,983,986]) v JOIN public.historico_anos h ON h.id=batch_id(v+30);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(980),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $read$
BEGIN
 IF (SELECT resultado_oficial FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(982)) IS DISTINCT FROM 'aprovado'
 OR (SELECT resultado_oficial FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(983)) IS DISTINCT FROM 'reprovado'
 OR (SELECT situacao_resultado FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(982)) IS DISTINCT FROM 'homologado'
 OR (SELECT acao_contextual FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(983)) IS DISTINCT FROM 'consultar_historico'
 OR EXISTS(SELECT 1 FROM public.v_student_lifecycle_status_v2 WHERE matricula_id IN(batch_id(984),batch_id(985)) AND resultado_oficial IS NOT NULL)
 OR EXISTS(SELECT 1 FROM public.v_student_lifecycle_status_v2 WHERE matricula_id=batch_id(986))
 THEN RAISE EXCEPTION 'CLOSED_READ_BASELINE_INVALID'; END IF;
END $read$;
RESET ROLE;
CREATE TEMP TABLE closed_read_before AS SELECT to_jsonb(v) AS result FROM public.v_student_lifecycle_status_v2 v WHERE matricula_id IN(batch_id(982),batch_id(983),batch_id(984),batch_id(985));
CREATE TEMP TABLE closed_evidence_before AS SELECT
 (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.historico_anos h) AS history,
 (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.historico_snapshot_locks l) AS locks,
 (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.matriculas m) AS enrollments;
