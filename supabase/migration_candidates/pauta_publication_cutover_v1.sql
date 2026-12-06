-- Explicit coordinated cutover only. Do not apply while legacy HTTP/worker writers remain live.
-- Combine with the canonical curricular activation transaction after draining jobs.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $cutover$
BEGIN
 IF internal.matricula_curricular_enabled_v1() THEN RAISE EXCEPTION 'PAUTA_CUTOVER_REQUIRES_CLOSED_GATE'; END IF;
 IF to_regprocedure('internal.pauta_publication_source_v1(text)') IS NULL OR
    to_regprocedure('public.pauta_lote_publicacao_v1(uuid,uuid,uuid,uuid,text,uuid,text,uuid)') IS NULL
 THEN RAISE EXCEPTION 'PAUTA_CUTOVER_SCHEMA_MISSING'; END IF;
 -- The deployment must separately quiesce dispatch and drain HTTP requests.
 LOCK TABLE public.pautas_lote_jobs,public.pautas_oficiais IN ACCESS EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM public.pautas_lote_jobs WHERE tipo IN('anual','trimestral') AND status IN('QUEUED','PROCESSING'))
 OR EXISTS(SELECT 1 FROM public.pautas_oficiais WHERE status='PROCESSING')
 THEN RAISE EXCEPTION 'PAUTA_CUTOVER_JOBS_ACTIVE'; END IF;
 REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.pautas_oficiais FROM PUBLIC,anon,authenticated,service_role;
END $cutover$;
COMMIT;
