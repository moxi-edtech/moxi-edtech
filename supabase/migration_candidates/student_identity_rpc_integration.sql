-- Candidate preflight: #525 already owns admission and import. Do not recreate either RPC
-- from the older #518 snapshots. Verified against production catalog on 2026-12-01.
BEGIN;
DO $check$
DECLARE r record; v_body text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.admissao_convert_to_matricula(uuid,uuid,jsonb)', '1d5f64f0110257f9128af057cabbbaf2'),
    ('public.importar_alunos_v4(uuid,uuid,text,date)', 'b0bfad84183a4e15e74c6a4cf0b64848')
  ) AS expected(signature,fingerprint)
  LOOP
    SELECT p.prosrc INTO v_body FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(r.signature);
    IF md5(v_body) IS DISTINCT FROM r.fingerprint
       OR position('internal.resolve_student_identity' IN v_body)=0 THEN
      RAISE EXCEPTION 'IDENTITY_RPC_BASE_DRIFT: %', r.signature;
    END IF;
  END LOOP;
END $check$;
COMMIT;
