```diff
--- /dev/null
+++ b/supabase/ops/candidates/school_whatsapp_meta_provider_type.sql
@@ -0,0 +1,7 @@
+BEGIN;
+ALTER TABLE public.school_notification_providers
+  DROP CONSTRAINT school_notification_providers_provider_type_check;
+ALTER TABLE public.school_notification_providers
+  ADD CONSTRAINT school_notification_providers_provider_type_check
+  CHECK (provider_type IN ('whatsapp_manual','whatsapp_waha','whatsapp_meta'));
+COMMIT;
```
