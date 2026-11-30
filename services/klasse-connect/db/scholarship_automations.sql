-- Candidate after secretary_automations.sql.
BEGIN;
-- Only explicit scholarship fields, not generic commercial discounts or reasons.
-- Strip free text from the competence chronology before deriving a version.
CREATE FUNCTION klasse_connect_private.scholarship_sms_version(p_integral boolean,p_inicio date,p_percent numeric,p_periodos jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT md5(jsonb_build_array(coalesce(p_integral,false),p_inicio,coalesce(p_percent,0),
 coalesce((SELECT jsonb_agg(jsonb_build_array(item->>'inicio',item->'percentagem') ORDER BY n)
 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_periodos)='array' THEN p_periodos ELSE '[]'::jsonb END) WITH ORDINALITY AS q(item,n)), '[]'::jsonb))::text);
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.scholarship_sms_version(boolean,date,numeric,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_connect_private.capture_scholarship_sms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v text; old_v text;
BEGIN
 v:=klasse_connect_private.scholarship_sms_version(NEW.bolsa_integral,NEW.bolsa_integral_inicio,NEW.bolsa_parcial_percentagem,NEW.bolsa_parcial_periodos);
 IF TG_OP='UPDATE' THEN
   old_v:=klasse_connect_private.scholarship_sms_version(OLD.bolsa_integral,OLD.bolsa_integral_inicio,OLD.bolsa_parcial_percentagem,OLD.bolsa_parcial_periodos);
   IF old_v=v THEN RETURN NEW; END IF;
   UPDATE klasse_connect_private.sms_source_signals SET source_version=NULL,processed_at=coalesce(processed_at,clock_timestamp())
   WHERE escola_id=OLD.escola_id AND event_key='scholarship.changed' AND source_id=OLD.id AND source_version IS NOT NULL;
   IF NOT (coalesce(OLD.bolsa_integral,false) OR coalesce(OLD.bolsa_parcial_percentagem,0)>0
     OR coalesce(NEW.bolsa_integral,false) OR coalesce(NEW.bolsa_parcial_percentagem,0)>0) THEN RETURN NEW; END IF;
 ELSE
   IF NOT (coalesce(NEW.bolsa_integral,false) OR coalesce(NEW.bolsa_parcial_percentagem,0)>0) THEN RETURN NEW; END IF;
 END IF;
 IF NEW.status::text IS DISTINCT FROM 'ativo' OR NEW.ativo IS DISTINCT FROM true OR NEW.aluno_id IS NULL THEN RETURN NEW; END IF;
 PERFORM klasse_connect_private.capture_sms_signal(NEW.escola_id,'scholarship.changed',NEW.id);
 UPDATE klasse_connect_private.sms_source_signals SET source_version=v
 WHERE escola_id=NEW.escola_id AND event_key='scholarship.changed' AND source_id=NEW.id
 AND processed_at IS NULL AND source_version IS NULL;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'klasse_sms_capture_scholarship_failed: %',SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_connect_private.capture_scholarship_sms() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER klasse_sms_scholarship_capture AFTER INSERT OR UPDATE OF bolsa_integral,bolsa_integral_inicio,bolsa_parcial_percentagem,bolsa_parcial_periodos ON public.matriculas FOR EACH ROW EXECUTE FUNCTION klasse_connect_private.capture_scholarship_sms();

CREATE FUNCTION klasse_connect_private.scholarship_sms_source(p_school uuid,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM klasse_connect_private.sms_source_signals s
 JOIN public.matriculas m ON m.escola_id=s.escola_id AND m.id=s.source_id
 JOIN public.alunos a ON a.escola_id=m.escola_id AND a.id=m.aluno_id
 JOIN klasse_connect_private.sms_guardian_consent c ON c.escola_id=a.escola_id AND c.aluno_id=a.id
 AND c.phone=klasse_connect_private.angola_mobile(a.telefone_responsavel)
 AND c.recorded_at<=s.captured_at AND c.revoked_at IS NULL AND c.expires_at>statement_timestamp()
 WHERE s.escola_id=p_school AND s.event_key='scholarship.changed' AND s.source_id=p_source
 AND m.status::text='ativo' AND m.ativo IS TRUE
 AND s.source_version=klasse_connect_private.scholarship_sms_version(m.bolsa_integral,m.bolsa_integral_inicio,m.bolsa_parcial_percentagem,m.bolsa_parcial_periodos)
 AND s.captured_at>statement_timestamp()-interval '6 hours'
 AND (s.captured_at AT TIME ZONE 'Africa/Luanda')::date=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
$$;
REVOKE ALL ON FUNCTION klasse_connect_private.scholarship_sms_source(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION klasse_connect_private.automation_source(p_school uuid,p_event text,p_source uuid)
RETURNS TABLE(aluno_id uuid,phone text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.id,klasse_connect_private.angola_mobile(a.telefone_responsavel)
 FROM public.mensalidades d JOIN public.alunos a ON a.escola_id=d.escola_id AND a.id=d.aluno_id
 WHERE d.id=p_source AND d.escola_id=p_school
 AND ((p_event='tuition.due_3d' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date+3)
 OR (p_event='tuition.overdue' AND d.data_vencimento=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date-1))
 AND lower(d.status::text) IN ('pendente','pago_parcial') AND coalesce(d.valor_previsto,d.valor,0)>coalesce(d.valor_pago_total,0)
 AND EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=d.escola_id AND m.aluno_id=a.id AND m.ano_letivo::text=d.ano_letivo
 AND (lower(coalesce(m.status::text,'')) IN ('ativo','ativa','active') OR m.ativo IS TRUE))
 AND EXISTS(SELECT 1 FROM public.school_operating_profiles p WHERE p.school_id=d.escola_id AND p.status='active' AND p.finance_model='tuition'
 AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date AND (p.effective_until IS NULL OR p.effective_until>=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date))
 UNION ALL
 SELECT o.aluno_id,o.phone FROM klasse_connect_private.operational_sms_source(p_school,p_event,p_source) o
 WHERE p_event IN ('payment.confirmed','receipt.available','attendance.absence','attendance.limit','enrollment.confirmed')
 UNION ALL
 SELECT x.aluno_id,x.phone FROM klasse_connect_private.secretary_sms_source(p_school,p_event,p_source) x
 WHERE p_event IN ('document.available','service.completed')
 UNION ALL
 SELECT b.aluno_id,b.phone FROM klasse_connect_private.scholarship_sms_source(p_school,p_source) b
 WHERE p_event='scholarship.changed';
$$;


UPDATE klasse_connect_private.sms_event_catalog SET implemented=true WHERE key='scholarship.changed';
COMMIT;
