BEGIN;
SET LOCAL lock_timeout='3s';
CREATE ROLE klasse_finalists_reader NOLOGIN NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public, auth, cc_security, klasse_private TO klasse_finalists_reader;
GRANT EXECUTE ON FUNCTION auth.uid(),
 cc_security.allowed_aluno(uuid,uuid), cc_security.allowed_turma(uuid,uuid,integer),
 public.current_tenant_escola_id(), public.klasse_auth_session_live(),
 public.klasse_institutional_membership_authority(uuid),
 klasse_private.institutional_membership_authority(uuid),
 public.klasse_pedagogical_backend_contract_v1(uuid)
 TO klasse_finalists_reader;
GRANT SELECT (id,escola_id,ano,ativo,data_inicio,data_fim,arquivado_em)
 ON public.anos_letivos TO klasse_finalists_reader;
GRANT SELECT (id,escola_id,matricula_id,aluno_id,origem_turma_id,destino_turma_id,
 origem_session_id,destino_session_id,tipo,status)
 ON public.matricula_reclassificacoes TO klasse_finalists_reader;
CREATE POLICY finalist_year_scope_v1 ON public.anos_letivos
 FOR SELECT TO klasse_finalists_reader
 USING (escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live());
CREATE POLICY finalist_pending_scope_v1 ON public.matricula_reclassificacoes
 FOR SELECT TO klasse_finalists_reader USING (
   escola_id=public.current_tenant_escola_id() AND public.klasse_auth_session_live()
   AND status='aguardando_destino'
   AND cc_security.allowed_aluno(escola_id,aluno_id)
   AND public.klasse_institutional_membership_authority(escola_id) @>
     jsonb_build_object('membership_role','diretor_pedagogico','school_id',escola_id,
       'user_id',auth.uid(),'capabilities',jsonb_build_array('students.read','classes.read','grades.read'))
   AND public.klasse_pedagogical_backend_contract_v1(escola_id) @>
     jsonb_build_object('version',1,'school_id',escola_id,'actor_id',auth.uid(),
       'worker',false,'privacy',true,'students',true)
 );
CREATE VIEW public.vw_pedagogical_finalists_pending_v1 WITH (security_barrier=true) AS
 SELECT r.id,r.escola_id,r.matricula_id,r.aluno_id,r.origem_turma_id AS turma_id,
        r.origem_session_id,r.destino_session_id,r.tipo
 FROM public.matricula_reclassificacoes r
 JOIN public.anos_letivos y ON y.escola_id=r.escola_id AND y.id=r.destino_session_id
 JOIN public.anos_letivos p ON p.escola_id=y.escola_id AND p.id=r.origem_session_id
 WHERE y.ativo AND y.arquivado_em IS NULL AND y.data_inicio <= (now() AT TIME ZONE 'Africa/Luanda')::date
   AND NOT EXISTS (SELECT FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
     AND a.ativo AND a.arquivado_em IS NULL AND a.id<>y.id)
   AND p.id=(SELECT a.id FROM public.anos_letivos a WHERE a.escola_id=y.escola_id
     AND NOT a.ativo AND a.ano<y.ano AND a.data_fim<=y.data_inicio
     AND a.data_fim<(now() AT TIME ZONE 'Africa/Luanda')::date
     ORDER BY a.ano DESC,a.id LIMIT 1)
   AND r.origem_turma_id IS NOT NULL AND r.destino_turma_id IS NOT NULL
   AND cc_security.allowed_turma(r.escola_id,r.origem_turma_id,p.ano)
   AND cc_security.allowed_turma(r.escola_id,r.destino_turma_id,y.ano);
REVOKE ALL ON public.vw_pedagogical_finalists_pending_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.vw_pedagogical_finalists_pending_v1 TO authenticated;
GRANT CREATE ON SCHEMA public TO klasse_finalists_reader;
GRANT klasse_finalists_reader TO postgres WITH INHERIT FALSE, SET TRUE;
ALTER VIEW public.vw_pedagogical_finalists_pending_v1 OWNER TO klasse_finalists_reader;
REVOKE SET OPTION FOR klasse_finalists_reader FROM postgres;
REVOKE CREATE ON SCHEMA public FROM klasse_finalists_reader;
NOTIFY pgrst,'reload schema';
COMMIT;
