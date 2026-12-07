-- CANDIDATE ONLY. Protect new RAA evidence namespace; existing archive users
-- retain their policies outside this prefix. No public ratification writer.
BEGIN;
-- The existing admission uploader compresses images to WebP. Keep the exact
-- reviewed bytes instead of transcoding evidence. Preserve all other MIME types.
UPDATE storage.buckets SET allowed_mime_types=array_append(allowed_mime_types,'image/webp')
 WHERE id='archive-retention' AND allowed_mime_types IS NOT NULL
 AND NOT ('image/webp'=ANY(allowed_mime_types));
CREATE POLICY raa_evidence_archive_anon_boundary_v1 ON storage.objects
 AS RESTRICTIVE FOR ALL TO anon
 USING (NOT (bucket_id='archive-retention' AND split_part(name,'/',2)='raa-evidence'))
 WITH CHECK (NOT (bucket_id='archive-retention' AND split_part(name,'/',2)='raa-evidence'));
CREATE POLICY raa_evidence_archive_user_boundary_v1 ON storage.objects
 AS RESTRICTIVE FOR ALL TO authenticated
 USING (NOT (bucket_id='archive-retention' AND split_part(name,'/',2)='raa-evidence'))
 WITH CHECK (NOT (bucket_id='archive-retention' AND split_part(name,'/',2)='raa-evidence'));

-- Owner-only precondition for a future ratification transaction.
-- The trusted server must first hash actual bytes, validate the document and
-- upload without upsert; a path/hash label alone does not prove authenticity.
-- This function validates the database binding, not the document content.
CREATE FUNCTION internal.raa_documentary_evidence_snapshot_v1(
 p_escola_id uuid,p_aluno_id uuid,p_historico_id uuid,p_disciplina_id uuid,
 p_object_id uuid,p_version text,p_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
 v_actor uuid := auth.uid();
 v_h public.historico_transitado_anos%ROWTYPE;
 v_o storage.objects%ROWTYPE;
 v_key text;
BEGIN
 IF v_actor IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT coalesce(public.raa_has_exact_school_role(p_escola_id,ARRAY['diretor','admin','admin_escola','staff_admin','admin_secretaria']),false)
 THEN RAISE EXCEPTION 'RAA_EVIDENCE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_aluno_id IS NULL OR p_historico_id IS NULL OR p_disciplina_id IS NULL
    OR p_object_id IS NULL OR p_version IS NULL OR length(btrim(p_version))=0
    OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'RAA_EVIDENCE_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_h FROM public.historico_transitado_anos h
 WHERE h.id=p_historico_id AND h.escola_id=p_escola_id AND h.aluno_id=p_aluno_id
 FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(
    SELECT 1 FROM public.alunos a WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id
 ) OR NOT EXISTS(
    SELECT 1 FROM public.anos_letivos y
    WHERE y.id=v_h.ano_letivo_id AND y.escola_id=p_escola_id
      AND y.ano=v_h.ano_letivo AND y.ativo=false
      AND EXISTS(SELECT 1 FROM public.anos_letivos current_year
                 WHERE current_year.escola_id=p_escola_id AND current_year.ativo
                   AND current_year.ano>y.ano)
 ) OR NOT EXISTS(
    SELECT 1 FROM public.classes cl WHERE cl.id=v_h.classe_id AND cl.escola_id=p_escola_id
      AND cl.curso_id IS NOT DISTINCT FROM v_h.curso_id
 ) OR NOT EXISTS(
    SELECT 1 FROM public.disciplinas_catalogo d WHERE d.id=p_disciplina_id AND d.escola_id=p_escola_id
 )
 THEN RAISE EXCEPTION 'RAA_EVIDENCE_SOURCE_INVALID' USING ERRCODE='23514'; END IF;

 v_key:=p_escola_id::text||'/raa-evidence/v1/'||p_aluno_id::text||'/'||
        p_historico_id::text||'/'||p_disciplina_id::text||'/'||p_sha256;
 SELECT * INTO v_o FROM storage.objects o
 WHERE o.id=p_object_id AND o.bucket_id='archive-retention'
   AND o.name=v_key AND o.version=p_version AND NOT o.is_delete_marker
 FOR SHARE;
 IF NOT FOUND THEN
   RAISE EXCEPTION 'RAA_EVIDENCE_ARCHIVE_MISMATCH' USING ERRCODE='23514';
 END IF;
 IF coalesce(v_o.metadata->>'mimetype','') NOT IN ('application/pdf','image/png','image/jpeg','image/webp')
 THEN RAISE EXCEPTION 'RAA_EVIDENCE_MEDIA_INVALID' USING ERRCODE='23514'; END IF;
 -- No historical numeric mark is fabricated. The future ratifier must confirm
 -- the actual pending discipline and equivalence from the reviewed evidence.
 RETURN jsonb_build_object('version',1,'escola_id',p_escola_id,'aluno_id',p_aluno_id,
   'historico_transitado_ano_id',v_h.id,'ano_letivo_id',v_h.ano_letivo_id,
   'ano_letivo',v_h.ano_letivo,'classe_id',v_h.classe_id,'curso_id',v_h.curso_id,
   'disciplina_id',p_disciplina_id,'archive_object_id',v_o.id,
   'archive_object_version',v_o.version,'sha256',p_sha256,'conferido_por',v_actor);
END;
$$;
REVOKE ALL ON FUNCTION internal.raa_documentary_evidence_snapshot_v1(uuid,uuid,uuid,uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
