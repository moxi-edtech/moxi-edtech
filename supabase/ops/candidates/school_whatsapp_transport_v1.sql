-- KLASSE — transporte WhatsApp escolar plug-and-play (WAHA xor WhatsApp Business/Meta).
--
-- Ordem de instalação (uma vez, por esta ordem, com homologação entre passos):
--   1. school_whatsapp_meta_credentials_v1.sql        (#1049, já em produção)
--   2. school_whatsapp_meta_provider_type.sql         (#1049)
--   3. school_whatsapp_meta_connection_configuration_v1.sql (#1050, só QA até agora)
--   4. este ficheiro
-- Não reaplicar nenhum passo já instalado. Este candidato NÃO activa nenhum
-- transporte: escolas WAHA ligadas mantêm-se activas (backfill), Meta fica
-- configurada/testada mas inactiva até activação explícita do Super Admin.
-- A conta institucional KLASSE nunca é credencial escolar: a rota recusa o
-- número institucional em guardar/testar/activar/enviar.
BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Transporte activo canónico no catálogo existente.
--    status continua a ser o estado da ligação (sessão WAHA / registo Meta);
--    is_active_transport é a escolha da escola. No máximo um activo.
-- ---------------------------------------------------------------------------
ALTER TABLE public.school_notification_providers
  ADD COLUMN IF NOT EXISTS is_active_transport boolean NOT NULL DEFAULT false;

-- Backfill: quem hoje envia por WAHA ligado continua a enviar por WAHA.
UPDATE public.school_notification_providers
   SET is_active_transport = true
 WHERE provider_type = 'whatsapp_waha' AND status = 'connected'
   AND NOT EXISTS (
     SELECT 1 FROM public.school_notification_providers other
      WHERE other.school_id = school_notification_providers.school_id
        AND other.is_active_transport);

CREATE UNIQUE INDEX IF NOT EXISTS ux_school_whatsapp_one_active_transport
  ON public.school_notification_providers (school_id)
  WHERE is_active_transport AND provider_type IN ('whatsapp_waha', 'whatsapp_meta');

-- ---------------------------------------------------------------------------
-- 2. Segredo da aplicação Meta por escola (assinatura do webhook), cifrado
--    com a mesma chave/AAD da credencial. Sem segredo não há activação.
-- ---------------------------------------------------------------------------
ALTER TABLE public.school_whatsapp_meta_credentials
  ADD COLUMN IF NOT EXISTS sealed_app_secret text
  CHECK (sealed_app_secret IS NULL OR (
    sealed_app_secret ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$'
    AND length(sealed_app_secret) BETWEEN 44 AND 5600));

-- Prova de verificação enriquecida: identidade do número, capacidade de envio
-- (tier) e modelos Utility aprovados na conta da escola, por revisão.
ALTER TABLE public.school_whatsapp_meta_connection_checks
  ADD COLUMN IF NOT EXISTS display_phone_number text,
  ADD COLUMN IF NOT EXISTS verified_name text,
  ADD COLUMN IF NOT EXISTS messaging_limit_tier text,
  ADD COLUMN IF NOT EXISTS approved_utility_templates jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Guardar/rodar credencial: garante linha no catálogo e invalida a
-- autorização anterior (transporte Meta deixa de estar activo; a prova da
-- revisão antiga já não é apresentada por #1050).
CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_sync_provider()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.school_notification_providers
    (school_id, provider_type, display_name, status, daily_limit, monthly_limit, config)
  VALUES (NEW.school_id, 'whatsapp_meta', 'WhatsApp Business (Meta)', 'disabled', 50, 500, '{}'::jsonb)
  ON CONFLICT (school_id, provider_type) DO UPDATE
    SET is_active_transport = false, updated_at = clock_timestamp();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_school_whatsapp_meta_sync_provider ON public.school_whatsapp_meta_credentials;
CREATE TRIGGER trg_school_whatsapp_meta_sync_provider
  AFTER INSERT OR UPDATE ON public.school_whatsapp_meta_credentials
  FOR EACH ROW EXECUTE FUNCTION public.school_whatsapp_meta_sync_provider();

-- Escolas já configuradas ganham a linha do catálogo, inactiva.
INSERT INTO public.school_notification_providers
  (school_id, provider_type, display_name, status, daily_limit, monthly_limit, config)
SELECT school_id, 'whatsapp_meta', 'WhatsApp Business (Meta)', 'disabled', 50, 500, '{}'::jsonb
  FROM public.school_whatsapp_meta_credentials
ON CONFLICT (school_id, provider_type) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Fila canónica: pin escola+transporte+revisão, resultado do despacho e
--    custo por escola. provider legado ('waha'/'meta') mantém-se para logs.
-- ---------------------------------------------------------------------------
ALTER TABLE public.communication_outbox
  DROP CONSTRAINT IF EXISTS communication_outbox_provider_channel_check;
ALTER TABLE public.communication_outbox
  ADD CONSTRAINT communication_outbox_provider_channel_check
  CHECK (provider IN ('waha', 'meta') AND channel = 'whatsapp');
ALTER TABLE public.communication_outbox
  ADD COLUMN IF NOT EXISTS transport text
    CHECK (transport IS NULL OR transport IN ('whatsapp_waha', 'whatsapp_meta')),
  ADD COLUMN IF NOT EXISTS credential_revision integer
    CHECK (credential_revision IS NULL OR credential_revision > 0),
  ADD COLUMN IF NOT EXISTS dispatch_outcome text
    CHECK (dispatch_outcome IS NULL OR dispatch_outcome IN ('accepted', 'not_sent', 'uncertain')),
  ADD COLUMN IF NOT EXISTS provider_error_code text,
  ADD COLUMN IF NOT EXISTS cost_category text,
  ADD COLUMN IF NOT EXISTS billable boolean;

ALTER TABLE public.outbox_notificacoes
  ADD COLUMN IF NOT EXISTS transport text
    CHECK (transport IS NULL OR transport IN ('whatsapp_waha', 'whatsapp_meta')),
  ADD COLUMN IF NOT EXISTS credential_revision integer
    CHECK (credential_revision IS NULL OR credential_revision > 0),
  ADD COLUMN IF NOT EXISTS dispatch_outcome text
    CHECK (dispatch_outcome IS NULL OR dispatch_outcome IN ('accepted', 'not_sent', 'uncertain')),
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

-- O claim marca a notificação como 'sending'; a restrição instalada não o previa.
ALTER TABLE public.outbox_notificacoes
  DROP CONSTRAINT IF EXISTS outbox_notificacoes_status_check;
ALTER TABLE public.outbox_notificacoes
  ADD CONSTRAINT outbox_notificacoes_status_check
  CHECK (status IN ('pending', 'processing', 'sending', 'sent', 'error'));

-- Resolução do transporte activo no servidor. Devolve null sem transporte.
CREATE OR REPLACE FUNCTION public.school_whatsapp_active_transport(p_school uuid)
RETURNS TABLE (transport text, credential_revision integer, session_name text,
               provider_status text, daily_limit integer, monthly_limit integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.provider_type,
         CASE WHEN p.provider_type = 'whatsapp_meta'
              THEN (SELECT c.revision FROM public.school_whatsapp_meta_credentials c
                     WHERE c.school_id = p.school_id) END,
         p.session_name, p.status, p.daily_limit, p.monthly_limit
    FROM public.school_notification_providers p
   WHERE p.school_id = p_school AND p.is_active_transport
     AND p.provider_type IN ('whatsapp_waha', 'whatsapp_meta')
$$;
REVOKE ALL ON FUNCTION public.school_whatsapp_active_transport(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.school_whatsapp_active_transport(uuid) TO service_role;

-- Pin no enqueue: quando a mensagem entra na fila (queued/approved) fixa o
-- transporte activo e a revisão da credencial. Sem transporte activo a
-- mensagem não entra na fila — nunca cai para o outro transporte.
CREATE OR REPLACE FUNCTION public.pin_communication_outbox_transport()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE active record;
BEGIN
  -- Retry de uma falha confirmada é uma nova decisão de despacho: re-fixa.
  IF TG_OP = 'UPDATE' AND OLD.status = 'failed' AND NEW.status = 'queued' THEN
    NEW.transport := NULL; NEW.credential_revision := NULL; NEW.dispatch_outcome := NULL;
  END IF;
  IF NEW.status IN ('queued', 'approved') AND NEW.transport IS NULL THEN
    SELECT * INTO active FROM public.school_whatsapp_active_transport(NEW.school_id);
    IF active.transport IS NULL THEN
      RAISE EXCEPTION 'SCHOOL_WHATSAPP_TRANSPORT_INACTIVE' USING ERRCODE = '55000';
    END IF;
    NEW.transport := active.transport;
    NEW.credential_revision := active.credential_revision;
    NEW.provider := CASE WHEN active.transport = 'whatsapp_meta' THEN 'meta' ELSE 'waha' END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pin_communication_outbox_transport ON public.communication_outbox;
CREATE TRIGGER trg_pin_communication_outbox_transport
  BEFORE INSERT OR UPDATE OF status ON public.communication_outbox
  FOR EACH ROW EXECUTE FUNCTION public.pin_communication_outbox_transport();

-- Claim da fila de comunicação: WAHA e Meta na mesma fila. 'sending' parado
-- só é reclamado no WAHA (id determinístico); Meta incerta nunca é
-- reclamada nem reenviada — fica para reconciliação.
CREATE OR REPLACE FUNCTION public.claim_communication_outbox(p_limit integer DEFAULT 25)
RETURNS SETOF public.communication_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT id
      FROM public.communication_outbox
     WHERE channel = 'whatsapp'
       AND (
         status IN ('approved', 'queued')
         OR (status = 'sending' AND sending_at < now() - interval '10 minutes'
             AND coalesce(transport, 'whatsapp_waha') = 'whatsapp_waha'
             AND dispatch_outcome IS DISTINCT FROM 'uncertain')
       )
       AND (next_retry_at IS NULL OR next_retry_at <= now())
       AND (requires_approval = false OR approved_by IS NOT NULL)
     ORDER BY queued_at NULLS LAST, created_at
     LIMIT GREATEST(1, LEAST(p_limit, 50))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.communication_outbox o
     SET status = 'sending', sending_at = now(), updated_at = now()
   WHERE o.id IN (SELECT id FROM candidate)
  RETURNING o.*;
END $$;
REVOKE ALL ON FUNCTION public.claim_communication_outbox(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_communication_outbox(integer) TO service_role;

-- Claim atómico das notificações WhatsApp (antes: select sem lock, corrida
-- entre workers). Fixa o transporte no claim quando ainda não está fixado;
-- sem transporte activo a linha fica pending e não é reclamada.
CREATE OR REPLACE FUNCTION public.claim_outbox_notificacoes_whatsapp(p_limit integer DEFAULT 25)
RETURNS SETOF public.outbox_notificacoes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT n.id
      FROM public.outbox_notificacoes n
     WHERE n.canal = 'whatsapp'
       AND n.destino IS NOT NULL AND n.mensagem IS NOT NULL
       AND (
         n.status = 'pending'
         OR (n.status = 'sending' AND n.claimed_at < now() - interval '10 minutes'
             AND coalesce(n.transport, 'whatsapp_waha') = 'whatsapp_waha'
             AND n.dispatch_outcome IS DISTINCT FROM 'uncertain')
       )
       AND EXISTS (SELECT 1 FROM public.school_notification_providers p
                    WHERE p.school_id = n.escola_id AND p.is_active_transport
                      AND p.provider_type IN ('whatsapp_waha', 'whatsapp_meta'))
     ORDER BY n.created_at
     LIMIT GREATEST(1, LEAST(p_limit, 50))
     FOR UPDATE SKIP LOCKED
  ), pinned AS (
    SELECT c.id, a.transport, a.credential_revision
      FROM candidate c
      JOIN public.outbox_notificacoes n ON n.id = c.id
      CROSS JOIN LATERAL public.school_whatsapp_active_transport(n.escola_id) a
  )
  UPDATE public.outbox_notificacoes n
     SET status = 'sending', claimed_at = now(),
         transport = coalesce(n.transport, pinned.transport),
         credential_revision = CASE WHEN n.transport IS NULL
                                    THEN pinned.credential_revision
                                    ELSE n.credential_revision END
    FROM pinned
   WHERE n.id = pinned.id
  RETURNING n.*;
END $$;
REVOKE ALL ON FUNCTION public.claim_outbox_notificacoes_whatsapp(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbox_notificacoes_whatsapp(integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Leitura/activação/desactivação (Super Admin, sessão viva, CAS, audit).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.school_whatsapp_transport_read_v1(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE
     OR public.klasse_auth_session_live() IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.escolas WHERE id = p_school) THEN
    RAISE invalid_parameter_value;
  END IF;
  SELECT jsonb_build_object(
    'activeTransport', (SELECT p.provider_type FROM public.school_notification_providers p
                         WHERE p.school_id = p_school AND p.is_active_transport
                           AND p.provider_type IN ('whatsapp_waha', 'whatsapp_meta')),
    'waha', (SELECT jsonb_build_object(
               'configured', true, 'status', p.status, 'active', p.is_active_transport,
               'displayName', p.display_name, 'dailyLimit', p.daily_limit,
               'monthlyLimit', p.monthly_limit, 'updatedAt', p.updated_at)
             FROM public.school_notification_providers p
             WHERE p.school_id = p_school AND p.provider_type = 'whatsapp_waha'),
    'meta', (SELECT jsonb_build_object(
               'configured', true, 'active', coalesce(p.is_active_transport, false),
               'revision', c.revision, 'accountId', c.account_id, 'phoneId', c.phone_id,
               'webhookSecretConfigured', c.sealed_app_secret IS NOT NULL,
               'dailyLimit', coalesce(p.daily_limit, 50),
               'monthlyLimit', coalesce(p.monthly_limit, 500),
               'connection', jsonb_build_object(
                 'state', CASE WHEN x.school_id IS NULL OR x.revision <> c.revision THEN 'unverified'
                               WHEN x.state = 'checking'
                                    AND x.started_at < statement_timestamp() - interval '30 seconds'
                               THEN 'unverified' ELSE x.state END,
                 'checkedAt', CASE WHEN x.revision = c.revision THEN x.checked_at END,
                 'displayPhoneNumber', CASE WHEN x.revision = c.revision THEN x.display_phone_number END,
                 'verifiedName', CASE WHEN x.revision = c.revision THEN x.verified_name END,
                 'messagingLimitTier', CASE WHEN x.revision = c.revision THEN x.messaging_limit_tier END,
                 'approvedUtilityTemplates', CASE WHEN x.revision = c.revision
                                                  THEN x.approved_utility_templates ELSE '[]'::jsonb END))
             FROM public.school_whatsapp_meta_credentials c
             LEFT JOIN public.school_notification_providers p
               ON p.school_id = c.school_id AND p.provider_type = 'whatsapp_meta'
             LEFT JOIN public.school_whatsapp_meta_connection_checks x
               ON x.school_id = c.school_id
             WHERE c.school_id = p_school),
    'uncertain', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', u.id, 'queue', u.queue, 'since', u.since)
                    ORDER BY u.since), '[]'::jsonb)
                  FROM (
                    SELECT id, 'communication' AS queue, sending_at AS since
                      FROM public.communication_outbox
                     WHERE school_id = p_school AND dispatch_outcome = 'uncertain'
                       AND status = 'sending'
                    UNION ALL
                    SELECT id, 'notifications', claimed_at
                      FROM public.outbox_notificacoes
                     WHERE escola_id = p_school AND dispatch_outcome = 'uncertain'
                       AND status = 'sending'
                    ORDER BY since LIMIT 10) u),
    'uncertainCount', (SELECT count(*) FROM (
                    SELECT 1 FROM public.communication_outbox
                     WHERE school_id = p_school AND dispatch_outcome = 'uncertain'
                       AND status = 'sending'
                    UNION ALL
                    SELECT 1 FROM public.outbox_notificacoes
                     WHERE escola_id = p_school AND dispatch_outcome = 'uncertain'
                       AND status = 'sending') u)
  ) INTO result;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.school_whatsapp_transport_activate_v1(
  p_school uuid, p_transport text, p_expected_active text,
  p_revision integer, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_active text; cred public.school_whatsapp_meta_credentials%ROWTYPE;
        proof public.school_whatsapp_meta_connection_checks%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE
     OR public.klasse_auth_session_live() IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  IF p_transport NOT IN ('whatsapp_waha', 'whatsapp_meta')
     OR length(coalesce(btrim(p_reason), '')) NOT BETWEEN 10 AND 500 THEN
    RAISE invalid_parameter_value;
  END IF;
  PERFORM 1 FROM public.escolas WHERE id = p_school FOR UPDATE;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  PERFORM 1 FROM public.school_notification_providers
   WHERE school_id = p_school
     AND provider_type IN ('whatsapp_waha', 'whatsapp_meta') FOR UPDATE;
  SELECT provider_type INTO current_active
    FROM public.school_notification_providers
   WHERE school_id = p_school AND is_active_transport
     AND provider_type IN ('whatsapp_waha', 'whatsapp_meta');
  -- CAS sobre a escolha actual: outra activação entretanto ganha.
  IF coalesce(current_active, 'none') IS DISTINCT FROM coalesce(p_expected_active, 'none') THEN
    RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409';
  END IF;
  IF p_transport = 'whatsapp_waha' THEN
    IF NOT EXISTS (SELECT 1 FROM public.school_notification_providers
                    WHERE school_id = p_school AND provider_type = 'whatsapp_waha'
                      AND status = 'connected') THEN
      RAISE EXCEPTION 'SCHOOL_WHATSAPP_WAHA_NOT_CONNECTED' USING ERRCODE = '55000';
    END IF;
  ELSE
    SELECT * INTO cred FROM public.school_whatsapp_meta_credentials
     WHERE school_id = p_school FOR UPDATE;
    IF NOT FOUND OR cred.revision IS DISTINCT FROM p_revision THEN
      RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409';
    END IF;
    IF cred.sealed_app_secret IS NULL THEN
      RAISE EXCEPTION 'SCHOOL_WHATSAPP_WEBHOOK_SECRET_MISSING' USING ERRCODE = '55000';
    END IF;
    SELECT * INTO proof FROM public.school_whatsapp_meta_connection_checks
     WHERE school_id = p_school;
    IF NOT FOUND OR proof.revision <> cred.revision OR proof.state <> 'verified'
       OR jsonb_array_length(coalesce(proof.approved_utility_templates, '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'SCHOOL_WHATSAPP_META_NOT_VERIFIED' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.school_notification_providers
      (school_id, provider_type, display_name, status, daily_limit, monthly_limit, config)
    VALUES (p_school, 'whatsapp_meta', 'WhatsApp Business (Meta)', 'connected', 50, 500, '{}'::jsonb)
    ON CONFLICT (school_id, provider_type) DO UPDATE SET status = 'connected';
  END IF;
  -- Primeiro sai o antigo: o índice só admite um activo em cada instante.
  UPDATE public.school_notification_providers
     SET is_active_transport = false, updated_at = clock_timestamp()
   WHERE school_id = p_school AND provider_type <> p_transport
     AND provider_type IN ('whatsapp_waha', 'whatsapp_meta');
  UPDATE public.school_notification_providers
     SET is_active_transport = true, updated_at = clock_timestamp()
   WHERE school_id = p_school AND provider_type = p_transport;
  INSERT INTO public.audit_logs(escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_school, auth.uid(), 'activate_transport', 'school_notification_providers',
          p_school::text, 'super_admin',
          jsonb_build_object('transport', p_transport, 'previous', current_active,
                             'revision', p_revision, 'reason', btrim(p_reason)));
  RETURN jsonb_build_object('activeTransport', p_transport);
END $$;

CREATE OR REPLACE FUNCTION public.school_whatsapp_transport_deactivate_v1(
  p_school uuid, p_expected_active text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_active text;
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE
     OR public.klasse_auth_session_live() IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  IF length(coalesce(btrim(p_reason), '')) NOT BETWEEN 10 AND 500 THEN
    RAISE invalid_parameter_value;
  END IF;
  PERFORM 1 FROM public.escolas WHERE id = p_school FOR UPDATE;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  SELECT provider_type INTO current_active
    FROM public.school_notification_providers
   WHERE school_id = p_school AND is_active_transport
     AND provider_type IN ('whatsapp_waha', 'whatsapp_meta') FOR UPDATE;
  IF coalesce(current_active, 'none') IS DISTINCT FROM coalesce(p_expected_active, 'none') THEN
    RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.school_notification_providers
     SET is_active_transport = false, updated_at = clock_timestamp()
   WHERE school_id = p_school
     AND provider_type IN ('whatsapp_waha', 'whatsapp_meta');
  INSERT INTO public.audit_logs(escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_school, auth.uid(), 'deactivate_transport', 'school_notification_providers',
          p_school::text, 'super_admin',
          jsonb_build_object('previous', current_active, 'reason', btrim(p_reason)));
  RETURN jsonb_build_object('activeTransport', null);
END $$;

-- Escrita de credencial com segredo do webhook (substitui a de #1049 mantendo
-- CAS/audit; segredo null mantém o anterior, excepto na primeira gravação
-- onde continua opcional — a activação é que o exige).
CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_write_v2(
  p_school uuid, p_account text, p_phone text, p_sealed text,
  p_sealed_app_secret text, p_revision integer, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.school_whatsapp_meta_credentials%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE
     OR public.klasse_auth_session_live() IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  IF p_school IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 2147483646
     OR coalesce(p_account, '') !~ '^[0-9]{5,32}$'
     OR coalesce(p_phone, '') !~ '^[0-9]{5,32}$'
     OR coalesce(p_sealed, '') !~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$'
     OR length(p_sealed) NOT BETWEEN 44 AND 5600
     OR (p_sealed_app_secret IS NOT NULL AND (
       p_sealed_app_secret !~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$'
       OR length(p_sealed_app_secret) NOT BETWEEN 44 AND 5600))
     OR length(coalesce(btrim(p_reason), '')) NOT BETWEEN 10 AND 500 THEN
    RAISE invalid_parameter_value;
  END IF;
  PERFORM 1 FROM public.escolas WHERE id = p_school FOR UPDATE;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  IF p_revision = 0 THEN
    INSERT INTO public.school_whatsapp_meta_credentials
      (school_id, account_id, phone_id, sealed_token, sealed_app_secret,
       revision, updated_at, updated_by)
    VALUES (p_school, p_account, p_phone, p_sealed, p_sealed_app_secret,
            1, clock_timestamp(), auth.uid())
    ON CONFLICT (school_id) DO NOTHING RETURNING * INTO c;
  ELSE
    UPDATE public.school_whatsapp_meta_credentials
       SET account_id = p_account, phone_id = p_phone, sealed_token = p_sealed,
           sealed_app_secret = coalesce(p_sealed_app_secret, sealed_app_secret),
           revision = revision + 1, updated_at = clock_timestamp(),
           updated_by = auth.uid()
     WHERE school_id = p_school AND revision = p_revision RETURNING * INTO c;
  END IF;
  IF c.school_id IS NULL THEN RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409'; END IF;
  INSERT INTO public.audit_logs(escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_school, auth.uid(), 'configure', 'school_whatsapp_meta_credentials',
          p_school::text, 'super_admin',
          jsonb_build_object('revision', c.revision, 'reason', btrim(p_reason),
                             'webhook_secret', c.sealed_app_secret IS NOT NULL));
  RETURN jsonb_build_object('accountId', c.account_id, 'phoneId', c.phone_id,
                            'revision', c.revision, 'updatedAt', c.updated_at,
                            'webhookSecretConfigured', c.sealed_app_secret IS NOT NULL);
END $$;

-- Início da verificação de #1050: o conflito passa a PT409, porque a API repete
-- 40001 sem parar. As permissões mantêm-se.
CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_connection_begin_v1(p_school uuid,p_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k public.school_whatsapp_meta_credentials%ROWTYPE; a uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO k FROM public.school_whatsapp_meta_credentials WHERE school_id=p_school FOR UPDATE;
 IF NOT FOUND OR k.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409'; END IF;
 IF EXISTS(SELECT 1 FROM public.school_whatsapp_meta_connection_checks WHERE school_id=p_school AND revision=p_revision AND started_at>t-interval '15 seconds' AND state='checking') THEN RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409'; END IF;
 INSERT INTO public.school_whatsapp_meta_connection_checks(school_id,revision,attempt_id,state,started_at,checked_at)
 VALUES(p_school,p_revision,a,'checking',t,NULL)
 ON CONFLICT(school_id) DO UPDATE SET revision=EXCLUDED.revision,attempt_id=EXCLUDED.attempt_id,state='checking',started_at=EXCLUDED.started_at,checked_at=NULL;
 RETURN jsonb_build_object('accountId',k.account_id,'phoneId',k.phone_id,'sealedToken',k.sealed_token,'attemptId',a,'revision',k.revision);
END $$;

-- Fim da verificação com prova enriquecida (substitui finish de #1050).
DROP FUNCTION IF EXISTS public.school_whatsapp_meta_connection_finish_v1(uuid, integer, uuid, boolean, uuid);
CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_connection_finish_v1(
  p_school uuid, p_revision integer, p_attempt uuid, p_verified boolean,
  p_actor uuid, p_proof jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE k public.school_whatsapp_meta_credentials%ROWTYPE;
        c public.school_whatsapp_meta_connection_checks%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR p_verified IS NULL OR p_attempt IS NULL THEN
    RAISE invalid_parameter_value;
  END IF;
  SELECT * INTO k FROM public.school_whatsapp_meta_credentials
   WHERE school_id = p_school FOR UPDATE;
  IF NOT FOUND OR k.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.school_whatsapp_meta_connection_checks
     SET state = CASE WHEN p_verified THEN 'verified' ELSE 'unverified' END,
         checked_at = clock_timestamp(),
         display_phone_number = CASE WHEN p_verified THEN p_proof->>'displayPhoneNumber' END,
         verified_name = CASE WHEN p_verified THEN p_proof->>'verifiedName' END,
         messaging_limit_tier = CASE WHEN p_verified THEN p_proof->>'messagingLimitTier' END,
         approved_utility_templates = CASE WHEN p_verified
           AND jsonb_typeof(p_proof->'approvedUtilityTemplates') = 'array'
           THEN p_proof->'approvedUtilityTemplates' ELSE '[]'::jsonb END
   WHERE school_id = p_school AND revision = p_revision AND attempt_id = p_attempt
     AND state = 'checking' AND started_at > clock_timestamp() - interval '30 seconds'
  RETURNING * INTO c;
  IF NOT FOUND THEN RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409'; END IF;
  INSERT INTO public.audit_logs(escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_school, p_actor, 'verify', 'school_whatsapp_meta_credentials',
          p_school::text, 'super_admin',
          jsonb_build_object('revision', p_revision, 'state', c.state,
            'approved_utility_templates',
            jsonb_array_length(c.approved_utility_templates)));
  RETURN jsonb_build_object('state', c.state, 'checkedAt', c.checked_at,
                            'revision', c.revision,
                            'displayPhoneNumber', c.display_phone_number,
                            'verifiedName', c.verified_name,
                            'messagingLimitTier', c.messaging_limit_tier,
                            'approvedUtilityTemplates', c.approved_utility_templates);
END $$;

-- Contexto do executor/webhook (service_role): credencial selada da escola
-- fixada na mensagem. Nunca devolve credencial de outra escola.
CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_dispatch_context_v1(
  p_school uuid, p_revision integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.school_whatsapp_meta_credentials%ROWTYPE; active boolean;
BEGIN
  SELECT * INTO c FROM public.school_whatsapp_meta_credentials WHERE school_id = p_school;
  IF NOT FOUND OR c.revision IS DISTINCT FROM p_revision THEN RETURN NULL; END IF;
  SELECT is_active_transport INTO active FROM public.school_notification_providers
   WHERE school_id = p_school AND provider_type = 'whatsapp_meta';
  RETURN jsonb_build_object('accountId', c.account_id, 'phoneId', c.phone_id,
                            'sealedToken', c.sealed_token, 'revision', c.revision,
                            'active', coalesce(active, false),
                            'approvedUtilityTemplates', coalesce(
                              (SELECT x.approved_utility_templates
                                 FROM public.school_whatsapp_meta_connection_checks x
                                WHERE x.school_id = p_school AND x.revision = c.revision
                                  AND x.state = 'verified'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_webhook_context_v1(p_phone text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.school_whatsapp_meta_credentials%ROWTYPE;
BEGIN
  IF coalesce(p_phone, '') !~ '^[0-9]{5,32}$' THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.school_whatsapp_meta_credentials WHERE phone_id = p_phone;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('schoolId', c.school_id, 'accountId', c.account_id,
                            'phoneId', c.phone_id,
                            'sealedAppSecret', c.sealed_app_secret,
                            'revision', c.revision);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Webhook Meta: dedup, estados monotónicos, custo, opt-out.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  person_type text NOT NULL DEFAULT 'other'
    CHECK (person_type IN ('student', 'guardian', 'staff', 'other')),
  person_id uuid,
  name text,
  phone_e164 text NOT NULL,
  whatsapp_opt_in boolean NOT NULL DEFAULT false,
  opt_in_source text,
  opt_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.notification_contacts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.school_whatsapp_meta_webhook_events (
  school_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  event_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('status', 'message')),
  provider_message_id text,
  status text,
  payload_sanitized jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (school_id, event_key)
);
ALTER TABLE public.school_whatsapp_meta_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_whatsapp_meta_webhook_events
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_webhook_apply_v1(
  p_school uuid, p_account text, p_phone text, p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ev jsonb; inserted integer := 0; applied integer := 0; rank_new integer;
BEGIN
  -- Identidade: o evento só entra se conta+número forem os da escola.
  IF NOT EXISTS (SELECT 1 FROM public.school_whatsapp_meta_credentials
                  WHERE school_id = p_school AND account_id = p_account
                    AND phone_id = p_phone) THEN
    RAISE insufficient_privilege;
  END IF;
  IF jsonb_typeof(p_events) <> 'array' OR jsonb_array_length(p_events) > 200 THEN
    RAISE invalid_parameter_value;
  END IF;
  FOR ev IN SELECT value FROM jsonb_array_elements(p_events) LOOP
    INSERT INTO public.school_whatsapp_meta_webhook_events
      (school_id, event_key, kind, provider_message_id, status, payload_sanitized)
    VALUES (p_school, ev->>'key', ev->>'kind', ev->>'providerMessageId',
            ev->>'status', coalesce(ev->'payload', '{}'::jsonb))
    ON CONFLICT (school_id, event_key) DO NOTHING;
    IF NOT FOUND THEN CONTINUE; END IF;  -- replay: dedup, sem reprocessar
    inserted := inserted + 1;
    IF ev->>'kind' = 'status' AND ev->>'providerMessageId' IS NOT NULL THEN
      rank_new := CASE ev->>'status' WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2
                                     WHEN 'read' THEN 3 WHEN 'failed' THEN 4 ELSE 0 END;
      IF rank_new > 0 THEN
        UPDATE public.communication_outbox
           SET status = (ev->>'status')::public.communication_outbox_status,
               sent_at = CASE WHEN ev->>'status' = 'sent'
                              THEN coalesce(sent_at, clock_timestamp()) ELSE sent_at END,
               delivered_at = CASE WHEN ev->>'status' IN ('delivered', 'read')
                                   THEN coalesce(delivered_at, clock_timestamp()) ELSE delivered_at END,
               read_at = CASE WHEN ev->>'status' = 'read'
                              THEN coalesce(read_at, clock_timestamp()) ELSE read_at END,
               failed_at = CASE WHEN ev->>'status' = 'failed'
                                THEN coalesce(failed_at, clock_timestamp()) ELSE failed_at END,
               last_error = CASE WHEN ev->>'status' = 'failed'
                                 THEN coalesce(ev->>'errorCode', 'META_DELIVERY_FAILED')
                                 ELSE last_error END,
               provider_error_code = coalesce(ev->>'errorCode', provider_error_code),
               cost_category = coalesce(ev->>'costCategory', cost_category),
               billable = coalesce((ev->>'billable')::boolean, billable),
               dispatch_outcome = 'accepted',
               updated_at = clock_timestamp()
         WHERE school_id = p_school AND transport = 'whatsapp_meta'
           AND provider_message_id = ev->>'providerMessageId'
           AND (CASE status::text WHEN 'sending' THEN 0 WHEN 'sent' THEN 1
                                  WHEN 'delivered' THEN 2 WHEN 'read' THEN 3
                                  WHEN 'failed' THEN 4 ELSE 9 END) < rank_new;
        IF FOUND THEN applied := applied + 1; END IF;
        UPDATE public.outbox_notificacoes
           SET status = CASE WHEN ev->>'status' = 'failed' THEN 'error' ELSE 'sent' END,
               dispatch_outcome = 'accepted',
               error_message = CASE WHEN ev->>'status' = 'failed'
                                    THEN coalesce(ev->>'errorCode', 'META_DELIVERY_FAILED')
                                    ELSE error_message END,
               processed_at = clock_timestamp()
         WHERE escola_id = p_school AND transport = 'whatsapp_meta'
           AND mensagem_id = ev->>'providerMessageId' AND status = 'sending';
      END IF;
    ELSIF ev->>'kind' = 'message' AND coalesce((ev->>'optOut')::boolean, false)
          AND ev->>'fromPhone' ~ '^[1-9][0-9]{7,14}$' THEN
      UPDATE public.notification_contacts
         SET whatsapp_opt_in = false, opt_in_source = 'whatsapp_stop',
             opt_in_at = clock_timestamp()
       WHERE school_id = p_school AND phone_e164 = '+' || (ev->>'fromPhone');
      IF NOT FOUND THEN
        INSERT INTO public.notification_contacts
          (school_id, person_type, name, phone_e164, whatsapp_opt_in, opt_in_source, opt_in_at)
        VALUES (p_school, 'other', NULL, '+' || (ev->>'fromPhone'), false,
                'whatsapp_stop', clock_timestamp());
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('inserted', inserted, 'applied', applied);
END $$;

-- Reconciliação manual de envio incerto: nunca reenvia, nunca cai para WAHA.
CREATE OR REPLACE FUNCTION public.school_whatsapp_meta_reconcile_v1(
  p_school uuid, p_queue text, p_id uuid, p_resolution text,
  p_provider_message_id text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE touched integer := 0;
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() IS NOT TRUE
     OR public.klasse_auth_session_live() IS NOT TRUE THEN
    RAISE insufficient_privilege;
  END IF;
  IF p_queue NOT IN ('communication', 'notifications')
     OR p_resolution NOT IN ('sent', 'failed')
     OR length(coalesce(btrim(p_reason), '')) NOT BETWEEN 10 AND 500
     OR (p_resolution = 'sent' AND coalesce(btrim(p_provider_message_id), '') = '') THEN
    RAISE invalid_parameter_value;
  END IF;
  PERFORM 1 FROM public.escolas WHERE id = p_school FOR UPDATE;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  -- O identificador da mensagem é reservado ao servidor; esta é a via autorizada.
  PERFORM set_config('app.communication_server_update', 'on', true);
  IF p_queue = 'communication' THEN
    UPDATE public.communication_outbox
       SET status = CASE WHEN p_resolution = 'sent' THEN 'sent' ELSE 'failed' END
                      ::public.communication_outbox_status,
           provider_message_id = CASE WHEN p_resolution = 'sent'
                                      THEN btrim(p_provider_message_id)
                                      ELSE provider_message_id END,
           dispatch_outcome = CASE WHEN p_resolution = 'sent' THEN 'accepted' ELSE 'not_sent' END,
           sent_at = CASE WHEN p_resolution = 'sent' THEN clock_timestamp() ELSE sent_at END,
           failed_at = CASE WHEN p_resolution = 'failed' THEN clock_timestamp() ELSE failed_at END,
           last_error = CASE WHEN p_resolution = 'failed' THEN 'META_UNCERTAIN_RECONCILED_FAILED' ELSE NULL END,
           updated_at = clock_timestamp()
     WHERE id = p_id AND school_id = p_school AND transport = 'whatsapp_meta'
       AND status = 'sending' AND dispatch_outcome = 'uncertain';
  ELSE
    UPDATE public.outbox_notificacoes
       SET status = CASE WHEN p_resolution = 'sent' THEN 'sent' ELSE 'error' END,
           mensagem_id = CASE WHEN p_resolution = 'sent'
                              THEN btrim(p_provider_message_id) ELSE mensagem_id END,
           dispatch_outcome = CASE WHEN p_resolution = 'sent' THEN 'accepted' ELSE 'not_sent' END,
           sent_at = CASE WHEN p_resolution = 'sent' THEN clock_timestamp() ELSE sent_at END,
           processed_at = clock_timestamp(),
           error_message = CASE WHEN p_resolution = 'failed'
                                THEN 'META_UNCERTAIN_RECONCILED_FAILED' ELSE NULL END
     WHERE id = p_id AND escola_id = p_school AND transport = 'whatsapp_meta'
       AND status = 'sending' AND dispatch_outcome = 'uncertain';
  END IF;
  GET DIAGNOSTICS touched = ROW_COUNT;
  IF touched = 0 THEN RAISE EXCEPTION 'SCHOOL_WHATSAPP_CONFLICT' USING ERRCODE = 'PT409'; END IF;
  INSERT INTO public.audit_logs(escola_id, actor_id, action, entity, entity_id, portal, details)
  VALUES (p_school, auth.uid(), 'reconcile_uncertain', 'school_whatsapp_meta',
          p_id::text, 'super_admin',
          jsonb_build_object('queue', p_queue, 'resolution', p_resolution,
                             'reason', btrim(p_reason)));
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION
  public.school_whatsapp_transport_read_v1(uuid),
  public.school_whatsapp_transport_activate_v1(uuid, text, text, integer, text),
  public.school_whatsapp_transport_deactivate_v1(uuid, text, text),
  public.school_whatsapp_meta_write_v2(uuid, text, text, text, text, integer, text),
  public.school_whatsapp_meta_reconcile_v1(uuid, text, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.school_whatsapp_transport_read_v1(uuid),
  public.school_whatsapp_transport_activate_v1(uuid, text, text, integer, text),
  public.school_whatsapp_transport_deactivate_v1(uuid, text, text),
  public.school_whatsapp_meta_write_v2(uuid, text, text, text, text, integer, text),
  public.school_whatsapp_meta_reconcile_v1(uuid, text, uuid, text, text, text)
  TO authenticated;
REVOKE ALL ON FUNCTION
  public.school_whatsapp_meta_connection_finish_v1(uuid, integer, uuid, boolean, uuid, jsonb),
  public.school_whatsapp_meta_dispatch_context_v1(uuid, integer),
  public.school_whatsapp_meta_webhook_context_v1(text),
  public.school_whatsapp_meta_webhook_apply_v1(uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.school_whatsapp_meta_connection_finish_v1(uuid, integer, uuid, boolean, uuid, jsonb),
  public.school_whatsapp_meta_dispatch_context_v1(uuid, integer),
  public.school_whatsapp_meta_webhook_context_v1(text),
  public.school_whatsapp_meta_webhook_apply_v1(uuid, text, text, jsonb)
  TO service_role;
COMMIT;
