BEGIN;
CREATE POLICY school_notification_providers_central_insert
  ON public.school_notification_providers AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (provider_type NOT IN ('whatsapp_waha','whatsapp_meta'));
CREATE POLICY school_notification_providers_central_update
  ON public.school_notification_providers AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (provider_type NOT IN ('whatsapp_waha','whatsapp_meta'))
  WITH CHECK (provider_type NOT IN ('whatsapp_waha','whatsapp_meta'));
CREATE POLICY school_notification_providers_central_delete
  ON public.school_notification_providers AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING (provider_type NOT IN ('whatsapp_waha','whatsapp_meta'));
COMMIT;
