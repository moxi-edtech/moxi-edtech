BEGIN;
ALTER TABLE public.school_notification_providers
  DROP CONSTRAINT school_notification_providers_type_check;
ALTER TABLE public.school_notification_providers
  ADD CONSTRAINT school_notification_providers_type_check
  CHECK (provider_type IN ('whatsapp_manual','whatsapp_waha','email','sms','whatsapp_official','whatsapp_meta'));
COMMIT;
