-- Director notices extend #942's ledger and global school quota. Candidate
-- only: install after the professor pilot schema, with no replay.
BEGIN;
ALTER TABLE public.klasse_academic_whatsapp_dispatch
 ALTER COLUMN professor_id DROP NOT NULL, ALTER COLUMN periodo_id DROP NOT NULL,
 ALTER COLUMN trimestre DROP NOT NULL, ALTER COLUMN prazo DROP NOT NULL,
 ADD COLUMN notice_kind text NOT NULL DEFAULT 'professor',
 ADD COLUMN scope_ref text, ADD COLUMN pending_count integer,
 ADD CONSTRAINT academic_whatsapp_dispatch_kind_shape CHECK (
  (notice_kind='professor' AND professor_id IS NOT NULL AND periodo_id IS NOT NULL AND trimestre IS NOT NULL AND trimestre BETWEEN 1 AND 3 AND prazo IS NOT NULL AND scope_ref IS NULL AND pending_count IS NULL)
  OR (notice_kind IN ('academic','collections') AND professor_id IS NULL AND periodo_id IS NULL AND trimestre IS NULL AND prazo IS NULL AND scope_ref IS NOT NULL AND length(scope_ref) BETWEEN 1 AND 120 AND pending_count IS NOT NULL AND pending_count BETWEEN 1 AND 1000000)
 ),
 ADD CONSTRAINT director_whatsapp_scope_unique UNIQUE(escola_id,user_id,notice_kind,scope_ref);
CREATE TABLE public.klasse_director_whatsapp_gates(
 escola_id uuid NOT NULL REFERENCES public.escolas(id), kind text NOT NULL CHECK(kind IN ('academic','collections')),
 enabled boolean NOT NULL DEFAULT false, utility_verified_at timestamptz,
 PRIMARY KEY(escola_id,kind)
);
CREATE TABLE public.klasse_director_whatsapp_consents(
 escola_id uuid NOT NULL REFERENCES public.escolas(id), user_id uuid NOT NULL REFERENCES auth.users(id),
 kind text NOT NULL CHECK(kind IN ('academic','collections')),
 phone_norm text NOT NULL CHECK(phone_norm ~ '^2449[0-9]{8}$'),
 consent_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 PRIMARY KEY(escola_id,user_id,kind), CHECK(revoked_at IS NULL OR revoked_at>=consent_at)
);
ALTER TABLE public.klasse_director_whatsapp_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.klasse_director_whatsapp_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.klasse_director_whatsapp_gates,public.klasse_director_whatsapp_consents FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.klasse_director_whatsapp_gates TO service_role;
-- No direct table writes to consent, only self-service RPC / signed STOP.
CREATE POLICY director_whatsapp_outbox_direct_guard ON public.outbox_events AS RESTRICTIVE FOR INSERT TO authenticated,anon
 WITH CHECK(event_type<>'director_whatsapp_notice' AND coalesce(idempotency_key,'') NOT LIKE 'director-wa:%' AND coalesce(dedupe_key,'') NOT LIKE 'director-wa:%');

CREATE FUNCTION klasse_private.director_whatsapp_verified_phone_v1(p_escola uuid,p_user uuid,p_kind text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT v.phone_norm
 FROM public.profiles p JOIN auth.users u ON u.id=p.user_id
 JOIN public.klasse_verified_phones v ON v.account_id=p.user_id
 JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola
 JOIN public.escolas e ON e.id=p_escola AND e.tenant_type='k12' AND e.status='ativa'
 WHERE p.user_id=p_user AND p.escola_id=p_escola AND p.deleted_at IS NULL
 AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
 AND ((p_kind='academic' AND p.role::text IN ('diretor','diretor_pedagogico','admin_financeiro'))
      OR (p_kind='collections' AND p.role::text IN ('diretor','admin_financeiro')))
 AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
 AND public.klasse_whatsapp_reset_norm(p.telefone)=v.phone_norm
 AND NOT EXISTS(SELECT 1 FROM public.profiles other WHERE other.user_id<>p_user AND other.deleted_at IS NULL AND public.klasse_whatsapp_reset_norm(other.telefone)=v.phone_norm)
 AND NOT EXISTS(SELECT 1 FROM public.alunos a WHERE public.klasse_whatsapp_reset_norm(a.encarregado_telefone)=v.phone_norm OR public.klasse_whatsapp_reset_norm(a.telefone_responsavel)=v.phone_norm)
 AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=p_escola AND s.user_id=p_user)
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION klasse_private.director_whatsapp_verified_phone_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION klasse_private.director_whatsapp_purpose_active_v1(p_escola uuid,p_kind text,p_require_utility boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_gates g
 JOIN public.klasse_director_whatsapp_gates d ON d.escola_id=g.escola_id AND d.kind=p_kind
 WHERE g.escola_id=p_escola AND g.enabled AND d.enabled
 AND (now() AT TIME ZONE 'Africa/Luanda')::date BETWEEN g.starts_on AND g.ends_on
 AND (NOT p_require_utility OR (d.utility_verified_at BETWEEN now()-interval '7 days' AND now()))
 AND (p_kind<>'academic' OR EXISTS(SELECT 1 FROM public.grade_deadline_digest_gates x WHERE x.escola_id=p_escola AND x.enabled)))
$$;
REVOKE ALL ON FUNCTION klasse_private.director_whatsapp_purpose_active_v1(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.director_whatsapp_preference_v1(p_escola_id uuid,p_kind text,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); phone text; available boolean; enabled boolean; allowed boolean;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'auth_required' USING ERRCODE='42501'; END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('academic','collections') THEN RAISE EXCEPTION 'invalid_purpose' USING ERRCODE='22023'; END IF;
 SELECT EXISTS(SELECT 1 FROM public.profiles p JOIN public.escola_users eu ON eu.user_id=p.user_id AND eu.escola_id=p_escola_id
  WHERE p.user_id=actor AND p.escola_id=p_escola_id AND p.deleted_at IS NULL AND eu.tenant_type='k12' AND eu.papel::text=p.role::text
  AND ((p_kind='academic' AND p.role::text IN ('diretor','diretor_pedagogico','admin_financeiro')) OR (p_kind='collections' AND p.role::text IN ('diretor','admin_financeiro')))) INTO allowed;
 IF NOT allowed THEN
   -- Revoke own consent even after role loss, but never expose another account.
   IF p_enabled IS FALSE THEN UPDATE public.klasse_director_whatsapp_consents SET revoked_at=now()
     WHERE escola_id=p_escola_id AND user_id=actor AND kind=p_kind AND revoked_at IS NULL; END IF;
   RETURN jsonb_build_object('available',false,'enabled',false,'verified',false);
 END IF;
 phone:=klasse_private.director_whatsapp_verified_phone_v1(p_escola_id,actor,p_kind);
 available:=klasse_private.director_whatsapp_purpose_active_v1(p_escola_id,p_kind,false);
 IF p_enabled IS FALSE THEN UPDATE public.klasse_director_whatsapp_consents SET revoked_at=now()
   WHERE escola_id=p_escola_id AND user_id=actor AND kind=p_kind AND revoked_at IS NULL;
 ELSIF p_enabled IS TRUE THEN
   IF NOT available OR phone IS NULL THEN RAISE EXCEPTION 'consent_not_available' USING ERRCODE='42501'; END IF;
   INSERT INTO public.klasse_director_whatsapp_consents(escola_id,user_id,kind,phone_norm,consent_at,revoked_at)
   VALUES(p_escola_id,actor,p_kind,phone,now(),NULL)
   ON CONFLICT(escola_id,user_id,kind) DO UPDATE SET phone_norm=excluded.phone_norm,consent_at=excluded.consent_at,revoked_at=NULL;
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.klasse_director_whatsapp_consents c WHERE c.escola_id=p_escola_id AND c.user_id=actor
  AND c.kind=p_kind AND c.revoked_at IS NULL AND c.phone_norm=phone) INTO enabled;
 RETURN jsonb_build_object('available',available,'enabled',enabled,'verified',phone IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.director_whatsapp_preference_v1(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.director_whatsapp_preference_v1(uuid,text,boolean) TO authenticated;

CREATE FUNCTION public.director_whatsapp_context_v1(p_escola_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE gate public.klasse_academic_whatsapp_gates%ROWTYPE; acad boolean; fin boolean; yr uuid; remaining integer; rec jsonb; hist jsonb; keys jsonb;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; month_start date:=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO gate FROM public.klasse_academic_whatsapp_gates WHERE escola_id=p_escola_id AND enabled AND today BETWEEN starts_on AND ends_on;
 IF NOT FOUND THEN RETURN NULL; END IF;
 acad:=klasse_private.director_whatsapp_purpose_active_v1(p_escola_id,'academic',true);
 fin:=klasse_private.director_whatsapp_purpose_active_v1(p_escola_id,'collections',true);
 IF NOT acad AND NOT fin THEN RETURN NULL; END IF;
 SELECT greatest(0,gate.monthly_limit-count(*)::int) INTO remaining FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=p_escola_id AND billing_month=month_start;
 IF fin AND (SELECT count(*) FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL)=1 THEN
  SELECT a.id INTO yr FROM public.anos_letivos a WHERE a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL;
 END IF;
 WITH opted AS (
   SELECT c.user_id,p.role::text AS role,
     bool_or(c.kind='academic') AS academic_opt_in,bool_or(c.kind='collections') AS collections_opt_in
   FROM public.klasse_director_whatsapp_consents c JOIN public.profiles p ON p.user_id=c.user_id AND p.escola_id=c.escola_id
   WHERE c.escola_id=p_escola_id AND c.revoked_at IS NULL AND c.consent_at<=now()
   AND ((c.kind='academic' AND acad) OR (c.kind='collections' AND fin))
   AND c.phone_norm=klasse_private.director_whatsapp_verified_phone_v1(c.escola_id,c.user_id,c.kind)
   GROUP BY c.user_id,p.role
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('escola_id',p_escola_id,'user_id',user_id,'role',role,
   'academic_opt_in',academic_opt_in,'collections_opt_in',collections_opt_in,'verified',true)),'[]'::jsonb),
 coalesce(jsonb_object_agg(user_id::text,(SELECT d.pending_count FROM public.klasse_academic_whatsapp_dispatch d
    WHERE d.escola_id=p_escola_id AND d.user_id=opted.user_id AND d.notice_kind='collections' AND d.state='accepted' AND d.scope_ref LIKE yr::text||':%'
    ORDER BY d.updated_at DESC LIMIT 1)) FILTER(WHERE collections_opt_in AND yr IS NOT NULL),'{}'::jsonb)
 INTO rec,hist FROM opted;
 SELECT coalesce(jsonb_agg('director-wa:'||escola_id::text||':'||user_id::text||':'||notice_kind||':'||scope_ref),'[]'::jsonb) INTO keys
 FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=p_escola_id AND notice_kind IN ('academic','collections')
 AND billing_month>=month_start-interval '1 month';
 RETURN jsonb_build_object('academic',acad,'collections',fin,'recipients',rec,'history',hist,'already_reserved',keys,'budget_remaining',remaining);
END $$;
REVOKE ALL ON FUNCTION public.director_whatsapp_context_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.director_whatsapp_context_v1(uuid) TO service_role;

-- The same global gate row lock used by teacher reservations protects all notice
-- kinds. Existing per-account/day uniqueness also applies across purposes.
CREATE FUNCTION public.director_whatsapp_reserve_v1(p_escola_id uuid,p_candidates jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g public.klasse_academic_whatsapp_gates%ROWTYPE; c jsonb; u uuid; v_kind text; v_ref text; v_pending integer; phone text; ev uuid; k text; total integer; queued integer:=0;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; month_start date:=date_trunc('month',now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_candidates) IS DISTINCT FROM 'array' OR jsonb_array_length(p_candidates)>100 THEN RETURN 0; END IF;
 SELECT * INTO g FROM public.klasse_academic_whatsapp_gates WHERE escola_id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR NOT g.enabled OR today NOT BETWEEN g.starts_on AND g.ends_on THEN RETURN 0; END IF;
 SELECT count(*) INTO total FROM public.klasse_academic_whatsapp_dispatch WHERE escola_id=p_escola_id AND billing_month=month_start;
 FOR c IN SELECT value FROM jsonb_array_elements(p_candidates) ORDER BY (value->>'kind'='academic') DESC LOOP
  EXIT WHEN total>=g.monthly_limit;
  BEGIN
   u:=(c->>'user_id')::uuid; v_kind:=c->>'kind'; v_ref:=c->>'ref'; v_pending:=(c->>'pending')::integer;
   IF u IS NULL OR v_kind IS NULL OR v_kind NOT IN ('academic','collections') OR v_ref IS NULL OR length(v_ref)>120 OR v_pending IS NULL OR v_pending NOT BETWEEN 1 AND 1000000
    OR (c->>'day')::date IS DISTINCT FROM today OR (c->>'escola_id')::uuid IS DISTINCT FROM p_escola_id
    OR NOT klasse_private.director_whatsapp_purpose_active_v1(p_escola_id,v_kind,true) THEN CONTINUE; END IF;
   IF v_kind='academic' AND (v_ref !~ '^[0-9a-fA-F-]{36}:[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z:(1|3)$'
    OR NOT EXISTS(SELECT 1 FROM public.periodos_letivos per WHERE per.escola_id=p_escola_id AND per.id=split_part(v_ref,':',1)::uuid)) THEN CONTINUE; END IF;
   IF v_kind='collections' AND (v_ref !~ '^[0-9a-fA-F-]{36}:[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR split_part(v_ref,':',2)::date IS DISTINCT FROM today
    OR extract(isodow FROM today)<>1 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos a WHERE a.id=split_part(v_ref,':',1)::uuid AND a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL)) THEN CONTINUE; END IF;
   phone:=klasse_private.director_whatsapp_verified_phone_v1(p_escola_id,u,v_kind);
   IF phone IS NULL OR NOT EXISTS(SELECT 1 FROM public.klasse_director_whatsapp_consents q WHERE q.escola_id=p_escola_id AND q.user_id=u AND q.kind=v_kind AND q.phone_norm=phone AND q.revoked_at IS NULL AND q.consent_at<=now()) THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM public.klasse_academic_whatsapp_dispatch d WHERE d.escola_id=p_escola_id AND d.user_id=u AND (d.send_day=today OR (d.notice_kind=v_kind AND d.scope_ref=v_ref))) THEN CONTINUE; END IF;
   k:='director-wa:'||p_escola_id::text||':'||u::text||':'||v_kind||':'||v_ref;
   INSERT INTO public.outbox_events(escola_id,event_type,dedupe_key,idempotency_key,payload)
     VALUES(p_escola_id,'director_whatsapp_notice',k,k,jsonb_build_object('user_id',u,'kind',v_kind,'ref',v_ref,'day',today))
     ON CONFLICT DO NOTHING RETURNING id INTO ev;
   IF ev IS NULL THEN CONTINUE; END IF;
   INSERT INTO public.klasse_academic_whatsapp_dispatch(event_id,escola_id,user_id,notice_kind,scope_ref,pending_count,send_day,billing_month)
     VALUES(ev,p_escola_id,u,v_kind,v_ref,v_pending,today,month_start);
   total:=total+1;queued:=queued+1;
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN CONTINUE;
  END;
 END LOOP;
 RETURN queued;
END $$;
REVOKE ALL ON FUNCTION public.director_whatsapp_reserve_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.director_whatsapp_reserve_v1(uuid,jsonb) TO service_role;

CREATE FUNCTION public.director_whatsapp_claim_v1(p_event uuid,p_escola_id uuid,p_user_id uuid,p_kind text,p_ref text,p_pending integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d public.klasse_academic_whatsapp_dispatch%ROWTYPE; phone text; today date:=(now() AT TIME ZONE 'Africa/Luanda')::date;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM public.klasse_academic_whatsapp_dispatch WHERE event_id=p_event AND escola_id=p_escola_id AND notice_kind IN ('academic','collections') FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('skip',true); END IF;
 IF d.state<>'reserved' THEN RETURN jsonb_build_object('skip',true,'review',d.state IN ('started','review','accepted')); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.outbox_events ev WHERE ev.id=p_event AND ev.escola_id=d.escola_id AND ev.event_type='director_whatsapp_notice' AND ev.status='processing' AND ev.locked_by='outbox_worker') THEN RETURN jsonb_build_object('skip',true); END IF;
 phone:=klasse_private.director_whatsapp_verified_phone_v1(d.escola_id,d.user_id,d.notice_kind);
 IF d.user_id IS DISTINCT FROM p_user_id OR d.notice_kind IS DISTINCT FROM p_kind OR d.scope_ref IS DISTINCT FROM p_ref OR d.send_day<>today
 OR p_pending IS NULL OR p_pending NOT BETWEEN 1 AND 1000000 OR NOT klasse_private.director_whatsapp_purpose_active_v1(d.escola_id,d.notice_kind,true)
 OR phone IS NULL OR NOT EXISTS(SELECT 1 FROM public.klasse_director_whatsapp_consents q WHERE q.escola_id=d.escola_id AND q.user_id=d.user_id AND q.kind=d.notice_kind AND q.phone_norm=phone AND q.revoked_at IS NULL AND q.consent_at<=now()) THEN
  UPDATE public.klasse_academic_whatsapp_dispatch SET state='suppressed',updated_at=now() WHERE event_id=p_event;
  RETURN jsonb_build_object('skip',true);
 END IF;
 UPDATE public.klasse_academic_whatsapp_dispatch SET state='started',pending_count=p_pending,updated_at=now() WHERE event_id=p_event;
 RETURN jsonb_build_object('school_id',d.escola_id,'user_id',d.user_id,'kind',d.notice_kind,'ref',d.scope_ref,'day',d.send_day,'to',phone);
END $$;
REVOKE ALL ON FUNCTION public.director_whatsapp_claim_v1(uuid,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.director_whatsapp_claim_v1(uuid,uuid,uuid,text,text,integer) TO service_role;

-- Same signed STOP handler, revoking both independently opted-in purposes.
CREATE OR REPLACE FUNCTION public.academic_whatsapp_revoke_phone_v1(p_phone text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE revoked boolean;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF p_phone IS NULL OR p_phone !~ '^2449[0-9]{8}$' THEN RETURN false; END IF;
 UPDATE public.klasse_academic_whatsapp_consents SET revoked_at=now() WHERE phone_norm=p_phone AND revoked_at IS NULL;
 revoked:=FOUND;
 UPDATE public.klasse_director_whatsapp_consents SET revoked_at=now() WHERE phone_norm=p_phone AND revoked_at IS NULL;
 RETURN revoked OR FOUND;
END $$;
REVOKE ALL ON FUNCTION public.academic_whatsapp_revoke_phone_v1(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.academic_whatsapp_revoke_phone_v1(text) TO service_role;
COMMIT;
