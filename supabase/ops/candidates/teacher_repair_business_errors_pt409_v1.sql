-- P0-1 (complemento da #838): school_teacher_repair_v1 deixa de usar 40001
-- para falhas de negocio.
-- TEACHER_REPAIR_SCOPE e TEACHER_REPAIR_CHANGED sao levantados depois de os
-- locks estarem obtidos e dependem so dos dados: repetir a transaccao da o
-- mesmo resultado. Com 40001 o PostgREST repete-a; com PT409 responde 409 uma vez.
-- O 40001 transitorio (lock falhado em public.horario_guard_row_lock) nao e
-- tocado: continua a ser levantado por essa funcao.
-- Depende da #838 apenas na ordem de rollout; nao altera as funcoes da #838.
-- Sem alteracao de dados, sem replay. md5(prosrc) lido em producao e em
-- klasse-homologacao a 21/12/2026 (iguais); divergente -> nada e instalado.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE FUNCTION pg_temp.teacher_repair_pt409(p_sig text, p_md5 text, p_count integer)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  fn regprocedure := to_regprocedure(p_sig);
  re constant text := $r$(RAISE EXCEPTION 'TEACHER_REPAIR_(?:SCOPE|CHANGED)' USING ERRCODE=)'40001'$r$;
  src text; ddl text; acl aclitem[]; owner_oid oid; n integer;
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'teacher repair pt409: % ausente; reconciliar.', p_sig; END IF;
  SELECT prosrc, pg_get_functiondef(oid), proacl, proowner
    INTO STRICT src, ddl, acl, owner_oid FROM pg_proc WHERE oid = fn;
  IF md5(src) <> p_md5 THEN
    RAISE EXCEPTION 'teacher repair pt409: % divergente (md5 %); reconciliar.', p_sig, md5(src);
  END IF;
  SELECT count(*) INTO n FROM regexp_matches(ddl, re, 'g');
  IF n <> p_count THEN
    RAISE EXCEPTION 'teacher repair pt409: % tem % ocorrencias, esperado %.', p_sig, n, p_count;
  END IF;
  ddl := regexp_replace(ddl, re, $r$\1'PT409'$r$, 'g');
  IF position('40001' IN ddl) > 0 THEN
    RAISE EXCEPTION 'teacher repair pt409: % ainda referencia 40001.', p_sig;
  END IF;
  EXECUTE ddl;  -- CREATE OR REPLACE: mesmo oid e grants
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid = fn
             AND (proowner <> owner_oid OR proacl IS DISTINCT FROM acl OR prosrc ~ '40001')) THEN
    RAISE EXCEPTION 'teacher repair pt409: % pos-verificacao falhou.', p_sig;
  END IF;
END
$fn$;

SELECT pg_temp.teacher_repair_pt409(
  'public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb)',
  '6fc1ade873b49075e9f818c4101073b2', 8);
DROP FUNCTION pg_temp.teacher_repair_pt409(text, text, integer);
COMMIT;
