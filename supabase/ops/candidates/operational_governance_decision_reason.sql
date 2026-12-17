-- Enforce reasons at the database boundary without replacing the installed transition writer.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.klasse_guard_reopening_decision_reason_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NEW.status IN ('APROVADO','REJEITADO','EXPIRADO')
 AND (TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status)
 AND length(btrim(coalesce(NEW.decisao_motivo,''))) NOT BETWEEN 5 AND 1000
 THEN RAISE EXCEPTION 'DECISION_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.klasse_guard_reopening_decision_reason_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_00_klasse_reopening_decision_reason
BEFORE INSERT OR UPDATE ON public.excecoes_pauta
FOR EACH ROW EXECUTE FUNCTION public.klasse_guard_reopening_decision_reason_v1();
COMMIT;
