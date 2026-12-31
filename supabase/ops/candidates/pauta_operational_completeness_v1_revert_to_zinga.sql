-- Guarded rollback to the authorised Zinga-only production baseline (not pristine).
-- Derived operational completeness, not a receipt, homologation or publication.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $patch$
DECLARE f regprocedure; d text; old text; replacement text; prior_acl aclitem[]; prior_owner oid; r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)',
  '1f6182642f1962196d7daf61ab74409d'),
 ('klasse_private.teacher_completion_v2(uuid,uuid,uuid)',
  '2fdf8e7f076f79ec908491c2fab1cf9e')
 ) v(sig,hash) LOOP
  f:=to_regprocedure(r.sig);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM r.hash
  THEN RAISE EXCEPTION 'PAUTA_OPERATIONAL_BASELINE_CHANGED: %',r.sig; END IF;
 END LOOP;

 f:='klasse_private.school_grade_progress_impl_v2(uuid,uuid,uuid,text,text,integer,uuid,boolean,integer)'::regprocedure;
 SELECT proacl,proowner INTO prior_acl,prior_owner FROM pg_proc WHERE oid=f;
 d:=pg_get_functiondef(f);
 old:='WHEN x.missing=0 THEN ''concluida''';
 replacement:=$scoped$WHEN x.missing=0 AND (o.conclusao_id IS NOT NULL OR (p_school='28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid AND p_period='d0203c26-f4e7-4450-ab57-fd04cc89cef8'::uuid)) THEN 'concluida' WHEN x.missing=0 THEN 'por_concluir'$scoped$;
 IF (length(d)-length(replace(d,old,'')))<>length(old) THEN RAISE EXCEPTION 'PAUTA_OPERATIONAL_STATE_ANCHOR_CHANGED'; END IF;
 d:=replace(d,old,replacement);
 -- Exact UUID lookup reuses the canonical reader with a single offering.
 -- Ordinary text search and existing authorisation remain unchanged.
 old:='(p_q='''' OR CASE WHEN p_q ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN td.id::text=lower(p_q) ELSE strpos(lower(concat_ws('' '',t.nome,t.turno,dc.nome,pf.nome)),lower(p_q))>0 END)';
 replacement:='(p_q='''' OR CASE WHEN p_school=''28fd197c-06f7-47a0-a15d-b3a14073697e''::uuid AND p_period=''d0203c26-f4e7-4450-ab57-fd04cc89cef8''::uuid AND p_q ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN td.id::text=lower(p_q) ELSE strpos(lower(concat_ws('' '',t.nome,t.turno,dc.nome,pf.nome)),lower(p_q))>0 END)';
 IF (length(d)-length(replace(d,old,'')))<>length(old) THEN RAISE EXCEPTION 'PAUTA_OPERATIONAL_SCOPE_ANCHOR_CHANGED'; END IF;
 d:=replace(d,old,replacement);
 EXECUTE d;
 IF md5(pg_get_functiondef(f)) IS DISTINCT FROM '6087d39afcf842d2e2e56c4a2560b11c' OR pg_get_functiondef(f) IS DISTINCT FROM d OR EXISTS(SELECT FROM pg_proc WHERE oid=f AND (proacl IS DISTINCT FROM prior_acl OR proowner IS DISTINCT FROM prior_owner))
 THEN RAISE EXCEPTION 'PAUTA_OPERATIONAL_READER_BOUNDARY_CHANGED'; END IF;

 f:='klasse_private.teacher_completion_v2(uuid,uuid,uuid)'::regprocedure;
 SELECT proacl,proowner INTO prior_acl,prior_owner FROM pg_proc WHERE oid=f;
 d:=pg_get_functiondef(f);
 -- Preserve the teacher's existing session, tenant, assignment and polo checks.
 -- Only the currently authorised offering is read in open classes.
 old:=$old$ IF ctx.status_fecho IS DISTINCT FROM 'ABERTO' OR ctx.status_validacao IS DISTINCT FROM 'ativo'
 OR EXISTS(SELECT FROM public.pautas_oficiais po WHERE po.escola_id=s AND po.turma_id=ctx.id AND po.periodo_letivo_id=pid AND po.status='SUCCESS')
 THEN RETURN EXISTS(SELECT FROM public.pauta_conclusoes pc WHERE pc.escola_id=s AND pc.turma_disciplina_id=tdid AND pc.periodo_letivo_id=pid); END IF;
 IF NOT EXISTS(SELECT FROM public.anos_letivos y WHERE y.id=ctx.session_id AND y.escola_id=s AND y.ativo AND y.arquivado_em IS NULL) THEN RETURN false; END IF;
 RETURN coalesce((SELECT i->>'estado'='concluida' FROM jsonb_array_elements(
   klasse_private.school_grade_progress_impl_v2(s,ctx.session_id,pid,tdid::text,'todos',0,NULL,true,50)->'items'
 ) i WHERE i->>'id'=tdid::text),false);$old$;
 replacement:=$new$ IF s IS DISTINCT FROM '28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid OR pid IS DISTINCT FROM 'd0203c26-f4e7-4450-ab57-fd04cc89cef8'::uuid THEN
 IF NOT EXISTS(SELECT FROM public.pauta_conclusoes pc WHERE pc.escola_id=s AND pc.turma_disciplina_id=tdid AND pc.periodo_letivo_id=pid) THEN RETURN false; END IF;
 IF ctx.status_fecho IS DISTINCT FROM 'ABERTO' OR ctx.status_validacao IS DISTINCT FROM 'ativo'
 OR EXISTS(SELECT FROM public.pautas_oficiais po WHERE po.escola_id=s AND po.turma_id=ctx.id AND po.periodo_letivo_id=pid AND po.status='SUCCESS')
 THEN RETURN true; END IF;
 RETURN coalesce((SELECT bool_and(pendentes=0) FROM klasse_private.pauta_cells_v2(s,ctx.session_id,ARRAY[ctx.id],tdid,pid)),false);
 END IF;
 IF ctx.status_fecho IS DISTINCT FROM 'ABERTO' OR ctx.status_validacao IS DISTINCT FROM 'ativo'
 OR EXISTS(SELECT FROM public.pautas_oficiais po WHERE po.escola_id=s AND po.turma_id=ctx.id AND po.periodo_letivo_id=pid AND po.status='SUCCESS')
 THEN RETURN EXISTS(SELECT FROM public.pauta_conclusoes pc WHERE pc.escola_id=s AND pc.turma_disciplina_id=tdid AND pc.periodo_letivo_id=pid); END IF;
 IF NOT EXISTS(SELECT FROM public.anos_letivos y WHERE y.id=ctx.session_id AND y.escola_id=s AND y.ativo AND y.arquivado_em IS NULL) THEN RETURN false; END IF;
 RETURN coalesce((SELECT i->>'estado'='concluida' FROM jsonb_array_elements(
   klasse_private.school_grade_progress_impl_v2(s,ctx.session_id,pid,tdid::text,'todos',0,NULL,true,50)->'items'
 ) i WHERE i->>'id'=tdid::text),false);$new$;
 IF (length(d)-length(replace(d,old,'')))<>length(old) THEN RAISE EXCEPTION 'PAUTA_OPERATIONAL_TEACHER_ANCHOR_CHANGED'; END IF;
 d:=replace(d,old,replacement);
 EXECUTE d;
 IF md5(pg_get_functiondef(f)) IS DISTINCT FROM 'f3aeca804d3d91926be9827521ecd65e' OR pg_get_functiondef(f) IS DISTINCT FROM d OR EXISTS(SELECT FROM pg_proc WHERE oid=f AND (proacl IS DISTINCT FROM prior_acl OR proowner IS DISTINCT FROM prior_owner))
 THEN RAISE EXCEPTION 'PAUTA_OPERATIONAL_TEACHER_BOUNDARY_CHANGED'; END IF;
END $patch$;
COMMIT;
