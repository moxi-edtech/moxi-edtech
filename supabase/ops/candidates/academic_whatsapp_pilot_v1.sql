-- PILOTO candidato, não instalar/ligar sem aprovação. Depende da pilha WhatsApp #937 e #918/#933.
BEGIN;
CREATE TABLE IF NOT EXISTS public.klasse_academic_whatsapp_gates(
 escola_id uuid PRIMARY KEY REFERENCES public.escolas(id),
 enabled boolean NOT NULL DEFAULT false,
 starts_on date NOT NULL,
 ends_on date NOT NULL CHECK(ends_on>=starts_on AND ends_on<=starts_on+31),
 monthly_limit integer NOT NULL DEFAULT 100 CHECK(monthly_limit BETWEEN 1 AND 100),
 utility_verified_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.klasse_academic_whatsapp_consents(
 escola_id uuid NOT NULL REFERENCES public.escolas(id), user_id uuid NOT NULL REFERENCES auth.users(id),
 phone_norm text NOT NULL CHECK(phone_norm ~ '^2449[0-9]{8}$'),
 consent_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 PRIMARY KEY(escola_id,user_id), CHECK(revoked_at IS NULL OR revoked_at>=consent_at)
);
CREATE TABLE IF NOT EXISTS public.klasse_academic_whatsapp_dispatch(
 event_id uuid PRIMARY KEY REFERENCES public.outbox_events(id),
 escola_id uuid NOT NULL REFERENCES public.escolas(id), user_id uuid NOT NULL REFERENCES auth.users(id),
 professor_id uuid NOT NULL, periodo_id uuid NOT NULL, trimestre integer NOT NULL CHECK(trimestre BETWEEN 1 AND 3),
 prazo timestamptz NOT NULL, send_day date NOT NULL, billing_month date NOT NULL,
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','started','accepted','review','suppressed')),
 provider_message_id text UNIQUE, delivered_at timestamptz, read_at timestamptz, failed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(escola_id,user_id,send_day), UNIQUE(escola_id,user_id,periodo_id,prazo,send_day),
 CHECK((state='accepted')=(provider_message_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS klasse_academic_whatsapp_dispatch_budget_idx ON public.klasse_academic_whatsapp_dispatch(escola_id,billing_month);
ALTER TABLE public.klasse_academic_whatsapp_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.klasse_academic_whatsapp_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.klasse_academic_whatsapp_dispatch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.klasse_academic_whatsapp_gates,public.klasse_academic_whatsapp_consents,public.klasse_academic_whatsapp_dispatch FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.klasse_academic_whatsapp_gates TO service_role;
GRANT SELECT ON public.klasse_academic_whatsapp_consents,public.klasse_academic_whatsapp_dispatch TO service_role;
-- A fila genérica nunca autoriza envio: só uma reserva neste ledger pode fazê-lo.
DROP POLICY IF EXISTS academic_whatsapp_outbox_direct_guard ON public.outbox_events;
CREATE POLICY academic_whatsapp_outbox_direct_guard ON public.outbox_events AS RESTRICTIVE FOR INSERT TO authenticated,anon
 WITH CHECK(event_type<>'grade_deadline_whatsapp' AND coalesce(idempotency_key,'') NOT LIKE 'academic-wa:%' AND coalesce(dedupe_key,'') NOT LIKE 'academic-wa:%');

CREATE OR REPLACE FUNCTION klasse_private.academic_whatsapp_verified_phone_v1(p_escola uuid,p_user uuid,p_prof uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT v.phone_norm
 FROM public.profiles p JOIN auth.users u ON u.id=p.user_id
 JOIN public.klasse_verified_phones v ON v.account_id=p.user_id
 JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola
 JOIN public.professores pr ON pr.profile_id=p.user_id AND pr.escola_id=p_escola
 JOIN public.escolas e ON e.id=p_escola AND e.tenant_type='k12' AND e.status='ativa'
 WHERE p.user_id=p_user AND p.escola_id=p_escola AND p.deleted_at IS NULL
 AND p.role::text='professor' AND eu.tenant_type='k12' AND eu.papel::text='professor'
 AND (p_prof IS NULL OR pr.id=p_prof)
 AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND public.klasse_whatsapp_reset_norm(p.telefone)=v.phone_norm
 AND NOT EXISTS(SELECT 1 FROM public.profiles other WHERE other.user_id<>p_user AND other.deleted_at IS NULL AND public.klasse_whatsapp_reset_norm(other.telefone)=v.phone_norm)
 AND NOT EXISTS(SELECT 1 FROM public.alunos a WHERE public.klasse_whatsapp_reset_norm(a.encarregado_telefone)=v.phone_norm OR public.klasse_whatsapp_reset_norm(a.telefone_responsavel)=v.phone_norm)
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola AND s.user_id=p_user)
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION klasse_private.academic_whatsapp_verified_phone_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preferência do próprio professor; não aceita telefone indicado pelo cliente.
CREATE OR REPLACE FUNCTION public.academic_whatsapp_preference_v1(p_escola_id uuid,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); phone text; available boolean; enabled boolean;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'auth_required' USING ERRCODE='42501'; END IF;
 phone:=klasse_private.academic_whatsapp_verified_phone_v1(p_escola_id,actor,NULL);
 SELECT EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_gates g WHERE g.escola_id=p_escola_id AND g.enabled AND (now() AT TIME ZONE 'Africa/Luanda')::date BETWEEN g.starts_on AND g.ends_on) INTO available;
 IF p_enabled IS FALSE THEN
   UPDATE public.klasse_academic_whatsapp_consents SET revoked_at=now()
   WHERE escola_id=p_escola_id AND user_id=actor AND revoked_at IS NULL;
 ELSIF p_enabled IS TRUE THEN
   IF NOT available OR phone IS NULL THEN RAISE EXCEPTION 'consent_not_available' USING ERRCODE='42501'; END IF;
   INSERT INTO public.klasse_academic_whatsapp_consents(escola_id,user_id,phone_norm,consent_at,revoked_at)
   VALUES(p_escola_id,actor,phone,now(),NULL)
   ON CONFLICT(escola_id,user_id) DO UPDATE SET phone_norm=excluded.phone_norm,consent_at=excluded.consent_at,revoked_at=NULL;
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_consents c WHERE c.escola_id=p_escola_id AND c.user_id=actor AND c.revoked_at IS NULL) INTO enabled;
 RETURN jsonb_build_object('available',available,'enabled',enabled,'verified',phone IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_preference_v1(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_preference_v1(uuid,boolean) TO authenticated;

-- Reserva atómica de todo o lote. Gate bloqueado por escola; nenhuma
-- tentativa, mesmo ambígua, é libertada da franquia para reenvio.
CREATE OR REPLACE FUNCTION public.academic_whatsapp_reserve_v1(p_escola_id uuid,p_candidates jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g public.klasse_academic_whatsapp_gates%ROWTYPE; c jsonb; u uuid; pr uuid; per uuid; prazo timestamptz; tri integer;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; month_start date:=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
 total integer; queued integer:=0; k text; ev uuid; phone text;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_candidates) IS DISTINCT FROM 'array' OR jsonb_array_length(p_candidates)>100 THEN RETURN 0; END IF;
 SELECT * INTO g FROM public.klasse_academic_whatsapp_gates WHERE escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR today NOT BETWEEN g.starts_on AND g.ends_on OR g.utility_verified_at IS NULL OR g.utility_verified_at<now()-interval '7 days' OR g.utility_verified_at>now() THEN RETURN 0; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.grade_deadline_digest_gates WHERE escola_id=p_escola_id AND enabled) THEN RETURN 0; END IF;
 SELECT count(*) INTO total FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=p_escola_id AND billing_month=month_start;
 FOR c IN SELECT * FROM jsonb_array_elements(p_candidates) LOOP
   EXIT WHEN total>=g.monthly_limit;
   BEGIN
     u:=(c->>'user_id')::uuid;pr:=(c->>'professor_id')::uuid;per:=(c->>'periodo_id')::uuid;prazo:=(c->>'deadline')::timestamptz;tri:=(c->>'trimestre')::int;
     IF u IS NULL OR pr IS NULL OR per IS NULL OR prazo IS NULL OR tri NOT BETWEEN 1 AND 3 OR (c->>'day')::date IS DISTINCT FROM today OR prazo<=now() OR prazo>now()+interval '3 days' OR (c->>'turmas')::int NOT BETWEEN 1 AND 10000 THEN CONTINUE; END IF;
     IF NOT EXISTS(SELECT 1 FROM public.periodos_letivos p WHERE p.id=per AND p.escola_id=p_escola_id AND p.numero=tri) THEN CONTINUE; END IF;
     IF EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=p_escola_id AND user_id=u AND send_day=today) THEN CONTINUE; END IF;
     phone:=klasse_private.academic_whatsapp_verified_phone_v1(p_escola_id,u,pr);
     IF phone IS NULL OR NOT EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_consents WHERE escola_id=p_escola_id AND user_id=u AND phone_norm=phone AND revoked_at IS NULL AND consent_at<=now()) THEN CONTINUE; END IF;
     k:='academic-wa:'||p_escola_id::text||':'||u::text||':'||today::text;
     INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload)
       VALUES(p_escola_id,'grade_deadline_whatsapp',k,k,jsonb_build_object('user_id',u,'professor_id',pr,'periodo_id',per,'trimestre',tri,'deadline',prazo,'day',today))
       ON CONFLICT DO NOTHING RETURNING id INTO ev;
     IF ev IS NULL THEN CONTINUE; END IF;
     INSERT INTO public.klasse_academic_whatsapp_dispatch(event_id,escola_id,user_id,professor_id,periodo_id,trimestre,prazo,send_day,billing_month)
       VALUES(ev,p_escola_id,u,pr,per,tri,prazo,today,month_start);
     total:=total+1;queued:=queued+1;
   EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN CONTINUE;
   END;
 END LOOP;
 RETURN queued;
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_reserve_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_reserve_v1(uuid,jsonb) TO service_role;

-- Congelamento antes do HTTP. Repetição após início exige revisão; nunca
-- volta a emitir mesmo se o fornecedor respondeu mas a gravação falhou.
CREATE OR REPLACE FUNCTION public.academic_whatsapp_claim_v1(p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.klasse_academic_whatsapp_dispatch%ROWTYPE; g public.klasse_academic_whatsapp_gates%ROWTYPE; phone text;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.klasse_academic_whatsapp_dispatch WHERE event_id=p_event FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('skip',true); END IF;
 IF d.state<>'reserved' THEN RETURN jsonb_build_object('review',d.state IN ('started','review','accepted'),'skip',true); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.outbox_events ev WHERE ev.id=p_event AND ev.escola_id=d.escola_id AND ev.event_type='grade_deadline_whatsapp' AND ev.status='processing' AND ev.locked_by='outbox_worker') THEN RETURN jsonb_build_object('skip',true); END IF;
 SELECT * INTO g FROM public.klasse_academic_whatsapp_gates WHERE escola_id=d.escola_id;
 phone:=klasse_private.academic_whatsapp_verified_phone_v1(d.escola_id,d.user_id,d.professor_id);
 IF NOT FOUND OR NOT g.enabled OR d.send_day<>today OR d.prazo<=now() OR today NOT BETWEEN g.starts_on AND g.ends_on OR g.utility_verified_at IS NULL OR g.utility_verified_at<now()-interval '7 days' OR g.utility_verified_at>now()
 OR phone IS NULL OR NOT EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_consents WHERE escola_id=d.escola_id AND user_id=d.user_id AND phone_norm=phone AND revoked_at IS NULL AND consent_at<=now())
 OR NOT EXISTS(SELECT 1 FROM public.grade_deadline_digest_gates WHERE escola_id=d.escola_id AND enabled) THEN
   UPDATE public.klasse_academic_whatsapp_dispatch SET state='suppressed',updated_at=now() WHERE event_id=p_event;
   RETURN jsonb_build_object('skip',true);
 END IF;
 UPDATE public.klasse_academic_whatsapp_dispatch SET state='started',updated_at=now() WHERE event_id=p_event;
 RETURN jsonb_build_object('school_id',d.escola_id,'user_id',d.user_id,'professor_id',d.professor_id,'periodo_id',d.periodo_id,'trimestre',d.trimestre,'deadline',d.prazo,'day',d.send_day,'to',phone);
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_claim_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_claim_v1(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.academic_whatsapp_finish_v1(p_event uuid,p_state text,p_provider_id text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF p_state NOT IN ('accepted','suppressed','review') OR (p_state='accepted' AND (p_provider_id IS NULL OR length(p_provider_id) NOT BETWEEN 1 AND 512)) OR (p_state<>'accepted' AND p_provider_id IS NOT NULL) THEN RETURN false; END IF;
 UPDATE public.klasse_academic_whatsapp_dispatch SET state=p_state,provider_message_id=p_provider_id,updated_at=now() WHERE event_id=p_event AND (state='started' OR (state='reserved' AND p_state='suppressed'));
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_finish_v1(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_finish_v1(uuid,text,text) TO service_role;
-- Inbound STOP honourado mesmo com gate desligado; sem resposta ou custo adicional.
CREATE OR REPLACE FUNCTION public.academic_whatsapp_revoke_phone_v1(p_phone text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF p_phone IS NULL OR p_phone !~ '^2449[0-9]{8}$' THEN RETURN false; END IF;
 UPDATE public.klasse_academic_whatsapp_consents SET revoked_at=now() WHERE phone_norm=p_phone AND revoked_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_revoke_phone_v1(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_revoke_phone_v1(text) TO service_role;
-- Apenas eventos Meta assinados e ID previamente armazenado; não inventar entrega.
CREATE OR REPLACE FUNCTION public.academic_whatsapp_status_v1(p_provider_id text,p_status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF p_provider_id IS NULL OR p_status NOT IN ('delivered','read','failed') THEN RETURN false; END IF;
 UPDATE public.klasse_academic_whatsapp_dispatch SET
   delivered_at=CASE WHEN p_status IN ('delivered','read') THEN coalesce(delivered_at,now()) ELSE delivered_at END,
   read_at=CASE WHEN p_status='read' THEN coalesce(read_at,now()) ELSE read_at END,
   failed_at=CASE WHEN p_status='failed' AND delivered_at IS NULL AND read_at IS NULL THEN coalesce(failed_at,now()) ELSE failed_at END,
   updated_at=now()
 WHERE provider_message_id=p_provider_id AND state='accepted';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_status_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_status_v1(text,text) TO service_role;
COMMIT;
