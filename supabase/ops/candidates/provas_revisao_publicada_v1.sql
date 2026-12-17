-- Revisão de provas publicadas ainda não realizadas (issue #721, fatia 1).
-- Candidato incremental forward-only. NÃO aplicar sem homologação.
-- Gate por escola fechado por defeito (provas_revisao_publicada_enabled=false):
-- aplicar o SQL não activa nada para escola nenhuma.
-- Aceita os dois baselines vivos do escritor canónico:
--   produção    c2ae8bcf8508039b65b02999491db1ed (candidato de autoria aplicado)
--   homologação 3058f0de1ef966de8fb1cf4cd6f4f1aa (sem assert de contexto de autoria)
-- Sem replay. A linha publicada nunca muda excepto em publicar_revisao.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regclass('klasse_presence_private.institutional_staff_rollout') IS NULL
 OR to_regprocedure('provas_private.pedagogical_review_allowed(uuid)') IS NULL
 OR to_regclass('public.provas_pedagogicas_versoes') IS NOT NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_private.provas_mutar(uuid,uuid,integer,text,jsonb)'))
    NOT IN ('c2ae8bcf8508039b65b02999491db1ed','3058f0de1ef966de8fb1cf4cd6f4f1aa')
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_private.calendario_prova_guard()'))
    IS DISTINCT FROM '4bf2b2ce6a079755fd060ef3065b295a'
 THEN RAISE EXCEPTION 'PROVAS_REVISAO_BASELINE_CHANGED'; END IF;
END $preflight$;

-- Gate de activação por escola, fechado por defeito.
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN provas_revisao_publicada_enabled boolean NOT NULL DEFAULT false;

-- Uma só tabela nova: revisão pendente + snapshots publicados/substituídos.
-- O contexto académico (ano/matriz/classe/disciplina/trimestre) não entra:
-- é o da prova e fica imutável na revisão por construção.
CREATE TABLE public.provas_pedagogicas_versoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL,
  prova_id uuid NOT NULL REFERENCES public.provas_pedagogicas(id),
  estado text NOT NULL CHECK (estado IN
    ('revisao_rascunho','revisao_em_revisao','publicada','substituida','descartada')),
  base_versao integer NOT NULL CHECK (base_versao > 0),
  revisao_versao integer NOT NULL DEFAULT 1 CHECK (revisao_versao > 0),
  autor_id uuid,
  tipo_prova text NOT NULL,
  apresentacao text NOT NULL,
  titulo text NOT NULL,
  duracao smallint NOT NULL,
  serie text NOT NULL,
  conteudo jsonb NOT NULL,
  data_realizacao date,
  hora_inicio time without time zone,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  submetida_em timestamptz,
  decidida_em timestamptz,
  decidida_por uuid,
  CHECK (hora_inicio IS NULL OR data_realizacao IS NOT NULL)
);
CREATE UNIQUE INDEX provas_versoes_uma_pendente_idx
  ON public.provas_pedagogicas_versoes(prova_id)
  WHERE estado IN ('revisao_rascunho','revisao_em_revisao');
CREATE INDEX provas_versoes_prova_idx
  ON public.provas_pedagogicas_versoes(prova_id, criado_em);
ALTER TABLE public.provas_pedagogicas_versoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.provas_pedagogicas_versoes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.provas_pedagogicas_versoes TO authenticated;
-- Mesma guarda restritiva de sessão viva da tabela principal.
CREATE POLICY klasse_live_session_guard ON public.provas_pedagogicas_versoes
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.klasse_auth_session_live()));
-- Leitura estreita: direcção/admin, autoridade pedagógica, autor da revisão
-- e professor atribuído autor da prova (ou de sistema). Secretaria e
-- distribuição nunca lêem revisão pendente nem snapshots.
CREATE POLICY provas_versoes_read ON public.provas_pedagogicas_versoes
  FOR SELECT TO authenticated
  USING (
    provas_private.provas_papel(escola_id,ARRAY['admin','admin_escola','diretor','staff_admin','admin_financeiro'])
    OR provas_private.pedagogical_review_allowed(escola_id)
    OR autor_id IS NOT DISTINCT FROM auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.provas_pedagogicas p
      WHERE p.id=prova_id AND p.escola_id=escola_id
        AND (p.autor_tipo='sistema' OR p.autor_id IS NOT DISTINCT FROM auth.uid())
        AND provas_private.provas_professor_atribuido(p.escola_id,p.ano_letivo_id,p.curso_matriz_id,p.trimestre)
    )
  );

-- Baseline snapshot das aprovadas existentes, sem fabricar aprovador nem data:
-- decidida_em/decidida_por copiam aprovado_em/aprovado_por (podem ser null).
INSERT INTO public.provas_pedagogicas_versoes
  (escola_id,prova_id,estado,base_versao,revisao_versao,autor_id,tipo_prova,
   apresentacao,titulo,duracao,serie,conteudo,data_realizacao,hora_inicio,
   criado_em,atualizado_em,decidida_em,decidida_por)
SELECT p.escola_id,p.id,'publicada',p.versao,1,p.autor_id,p.tipo_prova,
       p.apresentacao,p.titulo,p.duracao,p.serie,p.conteudo,p.data_realizacao,
       p.hora_inicio,p.criado_em,p.atualizado_em,p.aprovado_em,p.aprovado_por
FROM public.provas_pedagogicas p
WHERE p.estado='aprovada'
  AND NOT EXISTS (SELECT 1 FROM public.provas_pedagogicas_versoes v
                  WHERE v.prova_id=p.id AND v.estado='publicada');

-- Agendar serializa com publicar revisão: ordem de locks prova -> calendário.
CREATE OR REPLACE FUNCTION provas_private.calendario_prova_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.prova_id IS DISTINCT FROM OLD.prova_id OR (OLD.prova_id IS NOT NULL AND NEW.periodo_letivo_id IS DISTINCT FROM OLD.periodo_letivo_id) THEN RAISE EXCEPTION 'immutable_proof_link' USING ERRCODE='23514'; END IF;
   IF NEW.prova_id IS NOT NULL THEN
     PERFORM 1 FROM public.provas_pedagogicas p WHERE p.id=NEW.prova_id FOR SHARE;
   END IF;
   RETURN NEW;
 END IF;
 IF NEW.prova_id IS NULL THEN RETURN NEW; END IF;
 IF NOT provas_private.provas_papel(NEW.escola_id,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.provas_pedagogicas p WHERE p.id=NEW.prova_id FOR SHARE;
 IF NOT EXISTS (
  SELECT 1 FROM public.provas_pedagogicas p
  JOIN public.turma_disciplinas td ON td.id=NEW.turma_disciplina_id AND td.escola_id=p.escola_id AND td.turma_id=NEW.turma_id AND td.curso_matriz_id=p.curso_matriz_id
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p.escola_id AND t.ano_letivo_id=p.ano_letivo_id AND t.session_id=p.ano_letivo_id
  JOIN public.curso_matriz cm ON cm.id=p.curso_matriz_id AND cm.escola_id=p.escola_id AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id
  JOIN public.periodos_letivos pl ON pl.id=NEW.periodo_letivo_id AND pl.escola_id=p.escola_id AND pl.ano_letivo_id=p.ano_letivo_id AND pl.tipo='TRIMESTRE' AND pl.numero=p.trimestre
  WHERE p.id=NEW.prova_id AND p.escola_id=NEW.escola_id AND p.ano_letivo_id=NEW.ano_letivo_id AND p.estado='aprovada'
   AND (td.periodos_ativos IS NULL OR p.trimestre=ANY(td.periodos_ativos))
 ) THEN RAISE EXCEPTION 'invalid_proof_calendar_context' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION provas_private.calendario_prova_guard() FROM PUBLIC,anon,authenticated,service_role;

-- Escritor canónico: corpo do baseline de produção + seis acções de revisão.
-- exams.author sozinho propõe, nunca publica revisão. Professor atribuído
-- propõe e precisa de nova aprovação. Autoridade competente publica,
-- incluindo a sua própria revisão directamente do rascunho.
CREATE OR REPLACE FUNCTION provas_private.provas_mutar(p_escola uuid, p_id uuid, p_versao integer, p_acao text, p_dados jsonb)
 RETURNS provas_pedagogicas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.provas_pedagogicas; v_actor uuid:=auth.uid();
 v_admin_real boolean; v_admin boolean; v_prof boolean; v_review boolean; v_author boolean;
 v_competent boolean; v_proposer boolean; v_body jsonb; v_context record;
 v_date date; v_time time without time zone;
 v_rev public.provas_pedagogicas_versoes; v_has_rev boolean;
 v_scheduled boolean; v_audit text;
BEGIN
 v_admin_real:=provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']);
 v_prof:=provas_private.provas_papel(p_escola,ARRAY['professor']);
 v_review:=provas_private.pedagogical_review_allowed(p_escola);
 -- Homologação pode não ter o ramo de autoria: capability ausente = false.
 IF to_regprocedure('klasse_private.has_academic_capability(uuid,text)') IS NOT NULL THEN
   EXECUTE 'SELECT klasse_private.has_academic_capability($1,''exams.author'')'
     INTO v_author USING p_escola;
 ELSE v_author:=false; END IF;
 v_author:=coalesce(v_author,false);
 -- Secretaria (mesmo admin_secretaria) nunca publica nem lê revisão pendente.
 v_competent:=provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','staff_admin','admin_financeiro']) OR v_review;
 IF v_review AND NOT v_author AND NOT v_admin_real
    AND (p_acao IS NULL OR p_acao NOT IN ('aprovar','devolver','publicar_revisao','devolver_revisao')) THEN
  RAISE EXCEPTION 'pedagogical_review_only' USING ERRCODE='42501';
 END IF;
 v_admin:=v_admin_real OR v_review OR v_author;
 IF v_actor IS NULL OR NOT(v_admin OR v_prof) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_acao IS NULL OR p_acao NOT IN ('criar','guardar','submeter','aprovar','devolver','arquivar','duplicar',
   'iniciar_revisao','guardar_revisao','submeter_revisao','devolver_revisao','publicar_revisao','descartar_revisao')
 THEN RAISE EXCEPTION 'invalid_action' USING ERRCODE='22023'; END IF;
 IF p_acao<>'criar' THEN
   SELECT * INTO r FROM public.provas_pedagogicas WHERE id=p_id AND escola_id=p_escola FOR UPDATE;
   IF NOT FOUND OR NOT(v_admin OR (v_prof AND (r.autor_tipo='sistema' OR r.autor_id IS NOT DISTINCT FROM v_actor)
      AND provas_private.provas_professor_atribuido(r.escola_id,r.ano_letivo_id,r.curso_matriz_id,r.trimestre))) THEN
     RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
   END IF;
   -- Shared system exams can be edited/submitted, never archived or cloned by a teacher.
   IF NOT v_admin AND r.autor_tipo='sistema' AND p_acao NOT IN ('guardar','submeter',
      'iniciar_revisao','guardar_revisao','submeter_revisao','descartar_revisao') THEN
     RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
   END IF;
   IF v_review AND NOT v_author AND NOT v_admin_real AND r.estado<>'em_revisao'
      AND p_acao NOT IN ('publicar_revisao','devolver_revisao') THEN
     RAISE EXCEPTION 'pedagogical_review_requires_submission' USING ERRCODE='42501';
   END IF;
   IF v_author AND to_regprocedure('klasse_private.assert_pedagogical_exam_write_context(uuid,uuid,uuid,integer)') IS NOT NULL THEN
     EXECUTE 'SELECT klasse_private.assert_pedagogical_exam_write_context($1,$2,$3,$4)'
       USING p_escola,r.ano_letivo_id,r.curso_matriz_id,r.trimestre;
   END IF;
   -- Idempotência de publicar: revisão já publicada devolve a linha actual
   -- sem re-publicar, mesmo com o CAS antigo do retry.
   IF p_acao='publicar_revisao' AND jsonb_typeof(p_dados)='object' AND p_dados ? 'revisao_id' THEN
     SELECT * INTO v_rev FROM public.provas_pedagogicas_versoes
      WHERE id=(p_dados->>'revisao_id')::uuid AND prova_id=r.id AND escola_id=p_escola;
     IF FOUND AND v_rev.estado='publicada' AND v_competent THEN RETURN r; END IF;
   END IF;
   IF p_versao IS DISTINCT FROM r.versao THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001'; END IF;
 ELSE
   IF p_id IS NOT NULL OR p_versao IS NOT NULL THEN RAISE EXCEPTION 'invalid_id' USING ERRCODE='22023'; END IF;
 END IF;

 IF p_acao LIKE '%\_revisao' THEN
   -- Gate por escola, fechado por defeito.
   IF NOT EXISTS (SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
                  WHERE g.school_id=p_escola AND g.provas_revisao_publicada_enabled) THEN
     RAISE EXCEPTION 'provas_revisao_disabled' USING ERRCODE='42501';
   END IF;
   IF r.estado<>'aprovada' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
   v_proposer:=v_competent OR v_author
     OR (v_prof AND (r.autor_tipo='sistema' OR r.autor_id IS NOT DISTINCT FROM v_actor)
         AND provas_private.provas_professor_atribuido(r.escola_id,r.ano_letivo_id,r.curso_matriz_id,r.trimestre));
   -- «Ainda não realizada» no servidor, Africa/Luanda. Sem data e sem
   -- eventos = por agendar = editável. Uma turma que já realizou bloqueia.
   IF p_acao IN ('iniciar_revisao','submeter_revisao','publicar_revisao') THEN
     IF EXISTS (
       SELECT 1 FROM public.calendario_avaliacoes c
       WHERE c.prova_id=r.id AND c.escola_id=p_escola AND c.estado<>'cancelado'
         AND (c.realizacao_confirmada_em IS NOT NULL
              OR ((c.data + coalesce(c.fim, c.inicio + make_interval(mins=>r.duracao)))
                    AT TIME ZONE 'Africa/Luanda') <= clock_timestamp())
     ) OR (r.data_realizacao IS NOT NULL AND
       ((r.data_realizacao + coalesce(r.hora_inicio, time '00:00')
          + CASE WHEN r.hora_inicio IS NULL THEN interval '1 day'
                 ELSE make_interval(mins=>r.duracao) END)
          AT TIME ZONE 'Africa/Luanda') <= clock_timestamp())
     THEN RAISE EXCEPTION 'prova_ja_realizada' USING ERRCODE='22023'; END IF;
   END IF;
   SELECT * INTO v_rev FROM public.provas_pedagogicas_versoes
    WHERE prova_id=r.id AND escola_id=p_escola
      AND estado IN ('revisao_rascunho','revisao_em_revisao') FOR UPDATE;
   v_has_rev:=FOUND;
   v_scheduled:=EXISTS (SELECT 1 FROM public.calendario_avaliacoes c
                        WHERE c.prova_id=r.id AND c.escola_id=p_escola AND c.estado<>'cancelado');

   IF p_acao='iniciar_revisao' THEN
     IF NOT v_proposer THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
     IF NOT v_has_rev THEN
       INSERT INTO public.provas_pedagogicas_versoes
         (escola_id,prova_id,estado,base_versao,autor_id,tipo_prova,apresentacao,
          titulo,duracao,serie,conteudo,data_realizacao,hora_inicio)
       VALUES (p_escola,r.id,'revisao_rascunho',r.versao,v_actor,r.tipo_prova,
               r.apresentacao,r.titulo,r.duracao,r.serie,r.conteudo,
               r.data_realizacao,r.hora_inicio)
       RETURNING * INTO v_rev;
     END IF;
     -- Idempotente: revisão pendente existente é devolvida como está.
   ELSE
     IF NOT v_has_rev THEN RAISE EXCEPTION 'revisao_inexistente' USING ERRCODE='22023'; END IF;
     IF jsonb_typeof(p_dados) IS DISTINCT FROM 'object'
        OR (p_dados->>'revisao_id')::uuid IS DISTINCT FROM v_rev.id
        OR (p_dados->>'revisao_versao')::integer IS DISTINCT FROM v_rev.revisao_versao THEN
       RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001';
     END IF;
     IF v_rev.base_versao IS DISTINCT FROM r.versao THEN
       RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001';
     END IF;
   END IF;

   IF p_acao='guardar_revisao' THEN
     IF NOT v_proposer THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
     IF v_rev.estado<>'revisao_rascunho' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
     -- Contexto académico imutável na revisão.
     IF (p_dados ? 'ano_letivo_id' AND (p_dados->>'ano_letivo_id')::uuid IS DISTINCT FROM r.ano_letivo_id)
        OR (p_dados ? 'curso_matriz_id' AND (p_dados->>'curso_matriz_id')::uuid IS DISTINCT FROM r.curso_matriz_id)
        OR (p_dados ? 'trimestre' AND (p_dados->>'trimestre')::integer IS DISTINCT FROM r.trimestre)
        OR (p_dados ? 'classe' AND p_dados->>'classe' IS DISTINCT FROM r.classe)
        OR (p_dados ? 'disciplina' AND p_dados->>'disciplina' IS DISTINCT FROM r.disciplina) THEN
       RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501';
     END IF;
     IF p_dados ? 'apresentacao' AND (jsonb_typeof(p_dados->'apresentacao') IS DISTINCT FROM 'string' OR p_dados->>'apresentacao' NOT IN ('automatica','compacta','espacosa')) THEN RAISE EXCEPTION 'invalid_apresentacao' USING ERRCODE='22023'; END IF;
     IF p_dados ? 'data_realizacao' THEN
       IF jsonb_typeof(p_dados->'data_realizacao') NOT IN ('null','string') OR (p_dados->>'data_realizacao' IS NOT NULL AND p_dados->>'data_realizacao' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
       BEGIN v_date:=(p_dados->>'data_realizacao')::date;
       EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END;
       IF v_date NOT BETWEEN DATE '1900-01-01' AND DATE '2200-12-31' THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
     ELSE v_date:=v_rev.data_realizacao; END IF;
     IF p_dados ? 'hora_inicio' THEN
       IF jsonb_typeof(p_dados->'hora_inicio') NOT IN ('null','string') OR (p_dados->>'hora_inicio' IS NOT NULL AND p_dados->>'hora_inicio' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$') THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
       v_time:=(p_dados->>'hora_inicio')::time;
     ELSE v_time:=v_rev.hora_inicio; END IF;
     IF v_date IS NULL AND v_time IS NOT NULL THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
     -- Com agendamento activo, duração/data/tipo ficam os da publicada.
     IF v_scheduled AND (
          coalesce(p_dados->>'tipo_prova',v_rev.tipo_prova) IS DISTINCT FROM r.tipo_prova
          OR coalesce((p_dados->>'duracao')::smallint,v_rev.duracao) IS DISTINCT FROM r.duracao
          OR v_date IS DISTINCT FROM r.data_realizacao
          OR v_time IS DISTINCT FROM r.hora_inicio) THEN
       RAISE EXCEPTION 'prova_agendada_contexto_fixo' USING ERRCODE='22023';
     END IF;
     v_body:=coalesce(p_dados->'conteudo',v_rev.conteudo);
     PERFORM provas_private.provas_validar_blocos(v_body);
     UPDATE public.provas_pedagogicas_versoes SET
       tipo_prova=coalesce(p_dados->>'tipo_prova',tipo_prova),
       apresentacao=coalesce(p_dados->>'apresentacao',apresentacao),
       titulo=coalesce(p_dados->>'titulo',titulo),
       duracao=coalesce((p_dados->>'duracao')::smallint,duracao),
       serie=coalesce(p_dados->>'serie',serie),
       conteudo=v_body,data_realizacao=v_date,hora_inicio=v_time,
       revisao_versao=revisao_versao+1,atualizado_em=clock_timestamp()
     WHERE id=v_rev.id RETURNING * INTO v_rev;
   ELSIF p_acao='submeter_revisao' THEN
     IF NOT v_proposer THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
     IF v_rev.estado<>'revisao_rascunho' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
     PERFORM provas_private.provas_validar_blocos(v_rev.conteudo);
     IF NOT EXISTS(SELECT 1 FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre)
        OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_rev.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto'))
        OR EXISTS (
          WITH blocks AS (SELECT b,n FROM jsonb_array_elements(v_rev.conteudo) WITH ORDINALITY AS q(b,n))
          SELECT 1 FROM blocks g WHERE g.b->>'tipo'='grupo' AND NOT EXISTS (
            SELECT 1 FROM blocks q WHERE q.n>g.n AND q.n<coalesce((SELECT min(h.n) FROM blocks h WHERE h.n>g.n AND h.b->>'tipo'='grupo'),9223372036854775807::bigint) AND q.b->>'tipo' NOT IN ('grupo','texto')
          )
        ) THEN RAISE EXCEPTION 'empty_exam_group' USING ERRCODE='22023'; END IF;
     UPDATE public.provas_pedagogicas_versoes SET estado='revisao_em_revisao',
       submetida_em=clock_timestamp(),revisao_versao=revisao_versao+1,
       atualizado_em=clock_timestamp()
     WHERE id=v_rev.id RETURNING * INTO v_rev;
   ELSIF p_acao='devolver_revisao' THEN
     IF NOT v_competent THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
     IF v_rev.estado<>'revisao_em_revisao' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
     UPDATE public.provas_pedagogicas_versoes SET estado='revisao_rascunho',
       revisao_versao=revisao_versao+1,atualizado_em=clock_timestamp()
     WHERE id=v_rev.id RETURNING * INTO v_rev;
   ELSIF p_acao='descartar_revisao' THEN
     IF NOT (v_competent OR (v_proposer AND v_rev.autor_id IS NOT DISTINCT FROM v_actor)) THEN
       RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
     END IF;
     UPDATE public.provas_pedagogicas_versoes SET estado='descartada',
       decidida_em=clock_timestamp(),decidida_por=v_actor,
       revisao_versao=revisao_versao+1,atualizado_em=clock_timestamp()
     WHERE id=v_rev.id RETURNING * INTO v_rev;
   ELSIF p_acao='publicar_revisao' THEN
     -- exams.author sozinho NÃO publica; professor nunca publica.
     IF NOT v_competent THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
     -- Autoridade publica a sua directamente do rascunho; revisão de
     -- professor só depois de submetida.
     IF v_rev.estado='revisao_rascunho' AND v_rev.autor_id IS DISTINCT FROM v_actor THEN
       RAISE EXCEPTION 'pedagogical_review_requires_submission' USING ERRCODE='42501';
     END IF;
     PERFORM provas_private.provas_validar_blocos(v_rev.conteudo);
     IF NOT EXISTS(SELECT 1 FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre)
        OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_rev.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto'))
        OR EXISTS (
          WITH blocks AS (SELECT b,n FROM jsonb_array_elements(v_rev.conteudo) WITH ORDINALITY AS q(b,n))
          SELECT 1 FROM blocks g WHERE g.b->>'tipo'='grupo' AND NOT EXISTS (
            SELECT 1 FROM blocks q WHERE q.n>g.n AND q.n<coalesce((SELECT min(h.n) FROM blocks h WHERE h.n>g.n AND h.b->>'tipo'='grupo'),9223372036854775807::bigint) AND q.b->>'tipo' NOT IN ('grupo','texto')
          )
        ) THEN RAISE EXCEPTION 'empty_exam_group' USING ERRCODE='22023'; END IF;
     IF v_scheduled AND (v_rev.tipo_prova IS DISTINCT FROM r.tipo_prova
        OR v_rev.duracao IS DISTINCT FROM r.duracao
        OR v_rev.data_realizacao IS DISTINCT FROM r.data_realizacao
        OR v_rev.hora_inicio IS DISTINCT FROM r.hora_inicio) THEN
       RAISE EXCEPTION 'prova_agendada_contexto_fixo' USING ERRCODE='22023';
     END IF;
     -- Snapshot anterior -> substituida; revisão -> publicada; linha
     -- publicada recebe a revisão e versao+1. Agendamentos intactos,
     -- autor_tipo/importação intactos.
     UPDATE public.provas_pedagogicas_versoes SET estado='substituida'
      WHERE prova_id=r.id AND estado='publicada';
     UPDATE public.provas_pedagogicas SET
       tipo_prova=v_rev.tipo_prova,apresentacao=v_rev.apresentacao,
       titulo=v_rev.titulo,duracao=v_rev.duracao,serie=v_rev.serie,
       conteudo=v_rev.conteudo,data_realizacao=v_rev.data_realizacao,
       hora_inicio=v_rev.hora_inicio,estado='aprovada',
       aprovado_por=v_actor,aprovado_em=clock_timestamp(),
       versao=versao+1,atualizado_em=clock_timestamp()
     WHERE id=r.id RETURNING * INTO r;
     UPDATE public.provas_pedagogicas_versoes SET estado='publicada',
       base_versao=r.versao,decidida_em=clock_timestamp(),decidida_por=v_actor,
       revisao_versao=revisao_versao+1,atualizado_em=clock_timestamp()
     WHERE id=v_rev.id RETURNING * INTO v_rev;
   END IF;
   v_audit:='PROVA_REVISAO_'||upper(split_part(p_acao,'_',1));
   INSERT INTO public.audit_logs(escola_id,user_id,actor_id,acao,tabela,registro_id,action,entity,entity_id,details)
   VALUES(r.escola_id,(SELECT p.user_id FROM public.profiles p WHERE p.user_id=v_actor LIMIT 1),v_actor,
    v_audit,'provas_pedagogicas',r.id::text,v_audit,'provas_pedagogicas',r.id::text,
    jsonb_build_object('revisao_id',v_rev.id,'base_versao',v_rev.base_versao,
      'revisao_versao',v_rev.revisao_versao,'revisao_estado',v_rev.estado,
      'versao',r.versao,'estado',r.estado));
   RETURN r;
 END IF;

 IF p_acao IN ('criar','guardar') THEN
   IF p_acao='guardar' AND r.estado<>'rascunho' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(p_dados) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_data' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_context FROM provas_private.provas_opcoes(p_escola,(p_dados->>'ano_letivo_id')::uuid,(p_dados->>'curso_matriz_id')::uuid) o
   WHERE o.curso_matriz_id=(p_dados->>'curso_matriz_id')::uuid AND o.trimestre=(p_dados->>'trimestre')::integer;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   IF v_author AND to_regprocedure('klasse_private.assert_pedagogical_exam_write_context(uuid,uuid,uuid,integer)') IS NOT NULL THEN
     EXECUTE 'SELECT klasse_private.assert_pedagogical_exam_write_context($1,$2,$3,$4)'
       USING p_escola,v_context.ano_letivo_id,v_context.curso_matriz_id,v_context.trimestre;
   END IF;
   -- A teacher must not move a shared import into another class, discipline, year or trimester.
   IF p_acao='guardar' AND NOT v_admin AND r.autor_tipo='sistema' AND
      (v_context.ano_letivo_id IS DISTINCT FROM r.ano_letivo_id OR
       v_context.curso_matriz_id IS DISTINCT FROM r.curso_matriz_id OR
       v_context.trimestre IS DISTINCT FROM r.trimestre) THEN
     RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501';
   END IF;
   IF p_dados ? 'apresentacao' AND (jsonb_typeof(p_dados->'apresentacao') IS DISTINCT FROM 'string' OR p_dados->>'apresentacao' NOT IN ('automatica','compacta','espacosa')) THEN RAISE EXCEPTION 'invalid_apresentacao' USING ERRCODE='22023'; END IF;
   -- Omitted fields retain the saved schedule; explicit null clears it.
   IF p_dados ? 'data_realizacao' THEN
     IF jsonb_typeof(p_dados->'data_realizacao') NOT IN ('null','string') OR (p_dados->>'data_realizacao' IS NOT NULL AND p_dados->>'data_realizacao' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
     BEGIN v_date:=(p_dados->>'data_realizacao')::date;
     EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END;
     IF v_date NOT BETWEEN DATE '1900-01-01' AND DATE '2200-12-31' THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
   ELSE v_date:=r.data_realizacao; END IF;
   IF p_dados ? 'hora_inicio' THEN
     IF jsonb_typeof(p_dados->'hora_inicio') NOT IN ('null','string') OR (p_dados->>'hora_inicio' IS NOT NULL AND p_dados->>'hora_inicio' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$') THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
     v_time:=(p_dados->>'hora_inicio')::time;
   ELSE v_time:=r.hora_inicio; END IF;
   IF v_date IS NULL AND v_time IS NOT NULL THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
   v_body:=p_dados->'conteudo';
   PERFORM provas_private.provas_validar_blocos(v_body);
   IF p_acao='criar' THEN
     INSERT INTO public.provas_pedagogicas(escola_id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,data_realizacao,hora_inicio)
     VALUES(p_escola,v_actor,v_context.ano_letivo_id,v_context.curso_matriz_id,coalesce(p_dados->>'tipo_prova','trimestral'),coalesce(p_dados->>'apresentacao','automatica'),p_dados->>'titulo',v_context.classe,v_context.disciplina,v_context.ano_lectivo,v_context.trimestre,(p_dados->>'duracao')::smallint,p_dados->>'serie',v_body,v_date,v_time) RETURNING * INTO r;
   ELSE
     UPDATE public.provas_pedagogicas SET ano_letivo_id=v_context.ano_letivo_id,curso_matriz_id=v_context.curso_matriz_id,tipo_prova=coalesce(p_dados->>'tipo_prova','trimestral'),apresentacao=coalesce(p_dados->>'apresentacao',r.apresentacao),titulo=p_dados->>'titulo',classe=v_context.classe,disciplina=v_context.disciplina,ano_lectivo=v_context.ano_lectivo,trimestre=v_context.trimestre,duracao=(p_dados->>'duracao')::smallint,serie=p_dados->>'serie',conteudo=v_body,data_realizacao=v_date,hora_inicio=v_time,versao=versao+1,atualizado_em=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
   END IF;
 ELSIF p_acao='duplicar' THEN
   -- Duplicar copia sempre a publicada, nunca a revisão pendente.
   SELECT * INTO v_context FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   INSERT INTO public.provas_pedagogicas(escola_id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo)
   VALUES(p_escola,v_actor,v_context.ano_letivo_id,v_context.curso_matriz_id,r.tipo_prova,r.apresentacao,r.titulo,v_context.classe,v_context.disciplina,v_context.ano_lectivo,v_context.trimestre,r.duracao,r.serie,r.conteudo) RETURNING * INTO r;
 ELSE
   IF p_acao='arquivar' AND EXISTS (SELECT 1 FROM public.provas_pedagogicas_versoes v
       WHERE v.prova_id=r.id AND v.estado IN ('revisao_rascunho','revisao_em_revisao')) THEN
     RAISE EXCEPTION 'revisao_pendente' USING ERRCODE='22023';
   END IF;
   IF p_acao IN ('submeter','aprovar') AND NOT EXISTS(SELECT 1 FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre) THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   IF p_acao IN ('submeter','aprovar') AND (
     NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto')) OR EXISTS (
       WITH blocks AS (SELECT b,n FROM jsonb_array_elements(r.conteudo) WITH ORDINALITY AS q(b,n))
       SELECT 1 FROM blocks g WHERE g.b->>'tipo'='grupo' AND NOT EXISTS (
         SELECT 1 FROM blocks q WHERE q.n>g.n AND q.n<coalesce((SELECT min(h.n) FROM blocks h WHERE h.n>g.n AND h.b->>'tipo'='grupo'),9223372036854775807::bigint) AND q.b->>'tipo' NOT IN ('grupo','texto')
       )
     )
   ) THEN RAISE EXCEPTION 'empty_exam_group' USING ERRCODE='22023'; END IF;
   IF p_acao='submeter' AND r.estado='rascunho' AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto')) THEN r.estado:='em_revisao';
   ELSIF p_acao='aprovar' AND v_admin AND r.estado IN ('rascunho','em_revisao') THEN r.estado:='aprovada'; r.aprovado_por:=v_actor; r.aprovado_em:=clock_timestamp();
   ELSIF p_acao='devolver' AND v_admin AND r.estado='em_revisao' THEN r.estado:='rascunho';
   ELSIF p_acao='arquivar' AND (v_admin OR r.estado='rascunho') AND r.estado IN ('rascunho','aprovada') THEN r.estado:='arquivada';
   ELSE RAISE EXCEPTION 'invalid_transition' USING ERRCODE='42501'; END IF;
   UPDATE public.provas_pedagogicas SET estado=r.estado,aprovado_por=r.aprovado_por,aprovado_em=r.aprovado_em,versao=versao+1,atualizado_em=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
   -- Aprovação nova também nasce com snapshot publicado.
   IF p_acao='aprovar' THEN
     INSERT INTO public.provas_pedagogicas_versoes
       (escola_id,prova_id,estado,base_versao,autor_id,tipo_prova,apresentacao,
        titulo,duracao,serie,conteudo,data_realizacao,hora_inicio,decidida_em,decidida_por)
     VALUES (r.escola_id,r.id,'publicada',r.versao,r.autor_id,r.tipo_prova,
             r.apresentacao,r.titulo,r.duracao,r.serie,r.conteudo,
             r.data_realizacao,r.hora_inicio,r.aprovado_em,r.aprovado_por);
   END IF;
 END IF;
 -- Reuse the existing audit stream; do not put confidential questions or images in logs.
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,acao,tabela,registro_id,action,entity,entity_id,details)
 VALUES(r.escola_id,(SELECT p.user_id FROM public.profiles p WHERE p.user_id=v_actor LIMIT 1),v_actor,
  'PROVA_'||upper(p_acao),'provas_pedagogicas',r.id::text,
  'PROVA_'||upper(p_acao),'provas_pedagogicas',r.id::text,
  jsonb_build_object('versao',r.versao,'estado',r.estado,'autor_tipo',r.autor_tipo,'curso_matriz_id',r.curso_matriz_id,'trimestre',r.trimestre,'data_realizacao',r.data_realizacao,'hora_inicio',r.hora_inicio));
 RETURN r;
END;
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
