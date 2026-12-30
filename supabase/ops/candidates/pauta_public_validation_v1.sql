-- CANDIDATE ONLY. Install in homologation before deploying QR renderers.
-- Public proof is independent of the write/reservation token and binds an
-- immutable artifact edition. No grades, student identity, authority token,
-- storage path, URL or operational record leaves this SECURITY DEFINER.
BEGIN;
SET LOCAL lock_timeout='5s';
-- Selective indexes contain only confirmed partial direct editions.
CREATE INDEX pauta_direct_partial_key_v1_idx ON public.balcao_academic_operacoes(chave) WHERE resultado->>'direct_partial_v1'='true' AND resultado->>'status'='SUCCESS';
CREATE INDEX pauta_direct_partial_publication_v1_idx ON public.balcao_academic_operacoes(escola_id,(resultado->>'id')) WHERE resultado->>'direct_partial_v1'='true' AND resultado->>'status'='SUCCESS';
-- A direct partial edition is the immutable operation's confirmed PDF, not
-- a definitive canonical publication. The scope is sealed by the same actor
-- reservation and confirmation; current enrolment is deliberately irrelevant.
CREATE FUNCTION internal.pauta_direct_partial_edition_v1(p_key uuid)
RETURNS TABLE(escola_id uuid,turma_id uuid,periodo_id uuid,pdf_path text,issued_at timestamptz,checksum text,publicado_para_alunos boolean,publication_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT p.escola_id,p.turma_id,p.periodo_letivo_id,o.resultado->>'pdf_path',(o.resultado->>'issued_at')::timestamptz,
  o.resultado->>'checksum_sha256',coalesce(o.resultado->>'publicado_para_alunos'='true',false),p.id
 FROM public.balcao_academic_operacoes o
 JOIN public.pautas_oficiais p ON p.id::text=o.resultado->>'id' AND p.escola_id=o.escola_id
 JOIN storage.objects b ON b.bucket_id='pautas_oficiais_fechadas' AND b.name=o.resultado->>'pdf_path'
 WHERE o.chave=p_key AND o.acao='preparar_publicacao' AND NOT (o.payload?'job_id') AND o.payload->>'tipo'='trimestral'
 AND p.tipo='trimestral' AND p.periodo_letivo_id::text=o.payload->>'periodo_id'
 AND nullif(p.pdf_path,'') IS NULL
 AND o.resultado->>'status'='SUCCESS' AND o.resultado->>'partial'='true' AND o.resultado->>'direct_partial_v1'='true'
 AND o.resultado->>'pdf_path'=p.escola_id::text||'/'||p.turma_id::text||'/'||p.periodo_letivo_id::text||'/balcao/'||o.chave::text||'/'||(o.resultado->>'token')||'.pdf'
 AND o.resultado->>'token' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 AND o.resultado->>'checksum_sha256' ~ '^[0-9a-f]{64}$'
 AND b.user_metadata->>'klasse_pauta_verificacao'='v1' AND b.user_metadata->>'klasse_pauta_kind'='parcial'
 AND b.user_metadata->>'klasse_pauta_sha256'=o.resultado->>'checksum_sha256'
 AND b.archived_at IS NULL AND NOT coalesce(b.is_delete_marker,false)
 AND b.metadata->>'mimetype'='application/pdf' AND coalesce((b.metadata->>'size')::bigint,0)>=800
 AND (o.resultado->>'issued_at')::timestamptz<=now()
 AND NOT EXISTS (
   SELECT 1 FROM public.balcao_academic_operacoes n
   WHERE o.resultado->>'publicado_para_alunos'='true' AND n.id<>o.id AND n.escola_id=o.escola_id
    AND n.resultado->>'id'=o.resultado->>'id' AND n.resultado->>'direct_partial_v1'='true'
    AND n.resultado->>'status'='SUCCESS' AND n.resultado->>'publicado_para_alunos'='true'
    AND (n.resultado->>'issued_at')::timestamptz>(o.resultado->>'issued_at')::timestamptz
 );
$scope$;
REVOKE ALL ON FUNCTION internal.pauta_direct_partial_edition_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.pauta_validacao_publica_v1(p_kind text,p_public_id uuid,p_proof text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $verify$
 WITH candidatos AS (
   -- Definitive route: only the CURRENT confirmed canonical artifact. A
   -- failed republication may replace p.hash but keep the previous path;
   -- therefore derive the edition from the actual immutable filename.
   SELECT p.escola_id,p.turma_id,p.periodo_letivo_id,p.tipo,p.pdf_path,
     p.generated_at AS emitido_em,NULL::text AS item_checksum,(p.tipo='trimestral') AS publicado_para_alunos
   FROM public.pautas_oficiais p
   WHERE p_kind='oficial' AND p.id=p_public_id AND p.status='SUCCESS'
     AND p.tipo IN('trimestral','anual') AND p.generated_at IS NOT NULL
     AND p.generated_at<=now()
   UNION ALL
   -- A partial snapshot is NOT the definitive turma publication. It is
   -- verifiable only by the exact completed non-cancelled batch item,
   -- with the same server-attested operation, school, year and path.
   SELECT j.escola_id,i.turma_id,j.periodo_letivo_id,'trimestral',i.pdf_path,
     NULL::timestamptz,i.checksum_sha256,false
   FROM public.pautas_lote_itens i
   JOIN public.pautas_lote_jobs j ON j.id=i.job_id
   JOIN public.balcao_academic_operacoes b ON b.chave=i.id AND b.actor_id=j.created_by
   JOIN public.turmas t ON t.id=i.turma_id AND t.escola_id=j.escola_id AND t.session_id=j.ano_letivo_id
   WHERE p_kind='parcial' AND i.id=p_public_id AND j.tipo='trimestral'
     AND j.status='SUCCESS' AND j.cancel_requested_at IS NULL
     AND i.status='SUCCESS' AND i.checksum_sha256 ~ '^[0-9a-f]{64}$'
     AND (i.artifact_expires_at IS NULL OR i.artifact_expires_at>now())
     AND b.escola_id=j.escola_id AND b.acao='preparar_publicacao'
     AND b.payload=jsonb_build_object('job_id',j.id,'turma_id',i.turma_id,'periodo_id',j.periodo_letivo_id,'tipo',j.tipo)
     AND b.resultado->>'status'='SUCCESS' AND b.resultado->>'partial'='true'
     AND b.resultado->>'pdf_path'=i.pdf_path
     AND i.pdf_path=j.escola_id::text||'/'||i.turma_id::text||'/'||j.periodo_letivo_id::text||'/balcao/'||i.id::text||'/'||(b.resultado->>'token')||'.pdf'
     AND NOT EXISTS (SELECT 1 FROM public.pautas_oficiais p WHERE p.escola_id=j.escola_id AND p.turma_id=i.turma_id AND p.periodo_letivo_id=j.periodo_letivo_id AND p.tipo='trimestral' AND nullif(p.pdf_path,'') IS NOT NULL)
   UNION ALL
   SELECT d.escola_id,d.turma_id,d.periodo_id,'trimestral',d.pdf_path,d.issued_at,d.checksum,d.publicado_para_alunos
   FROM internal.pauta_direct_partial_edition_v1(p_public_id) d WHERE p_kind='parcial'
 ), provado AS (
   SELECT c.*,o.created_at AS object_created_at,o.user_metadata->>'klasse_pauta_sha256' AS checksum,
     e.nome AS escola,t.nome AS turma,y.ano::text AS ano,pe.numero AS trimestre
   FROM candidatos c
   JOIN public.escolas e ON e.id=c.escola_id
   JOIN public.turmas t ON t.id=c.turma_id AND t.escola_id=c.escola_id
   JOIN public.periodos_letivos pe ON pe.id=c.periodo_letivo_id AND pe.escola_id=c.escola_id AND pe.ano_letivo_id=t.session_id
   JOIN public.anos_letivos y ON y.id=pe.ano_letivo_id AND y.escola_id=c.escola_id
   JOIN storage.objects o ON o.bucket_id='pautas_oficiais_fechadas' AND o.name=c.pdf_path
   CROSS JOIN LATERAL (SELECT split_part(c.pdf_path,'/',6) AS ficheiro) f
   WHERE p_proof ~ '^[0-9a-f]{64}$'
     AND c.pdf_path LIKE c.escola_id::text||'/'||c.turma_id::text||'/'||c.periodo_letivo_id::text||'/balcao/%'
     AND cardinality(string_to_array(c.pdf_path,'/'))=6
     AND split_part(c.pdf_path,'/',5) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND f.ficheiro ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]pdf$'
     AND encode(sha256(convert_to('klasse:pauta-verificacao:v1:'||p_kind||':'||p_public_id::text||':'||left(f.ficheiro,-4),'UTF8')),'hex')=p_proof
     AND o.archived_at IS NULL AND coalesce(o.is_delete_marker,false)=false
     AND o.metadata->>'mimetype'='application/pdf'
     AND coalesce((o.metadata->>'size')::bigint,0)>=800
     AND o.user_metadata->>'klasse_pauta_verificacao'='v1'
     AND o.user_metadata->>'klasse_pauta_kind'=p_kind
     AND o.user_metadata->>'klasse_pauta_sha256' ~ '^[0-9a-f]{64}$'
     AND (p_kind<>'parcial' OR o.user_metadata->>'klasse_pauta_sha256'=c.item_checksum)
     AND (c.tipo<>'trimestral' OR pe.numero BETWEEN 1 AND 3)
     AND nullif(btrim(e.nome),'') IS NOT NULL AND nullif(btrim(t.nome),'') IS NOT NULL
 )
 SELECT CASE WHEN count(*)=1 THEN (jsonb_agg(jsonb_build_object(
   'tipo',tipo,'estado',p_kind,'escola',escola,'turma',turma,
   'ano',ano,'trimestre',CASE WHEN tipo='trimestral' THEN trimestre ELSE NULL END,
   'emitido_em',coalesce(emitido_em, object_created_at), 'checksum_sha256',checksum,'publicado_para_alunos',publicado_para_alunos
 ))->0) END FROM provado
$verify$;
REVOKE ALL ON FUNCTION public.pauta_validacao_publica_v1(text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pauta_validacao_publica_v1(text,uuid,text) TO anon,authenticated;
COMMIT;
