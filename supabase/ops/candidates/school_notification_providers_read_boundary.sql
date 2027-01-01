BEGIN;
DROP POLICY school_notification_providers_super_admin_all
  ON public.school_notification_providers;
CREATE POLICY school_notification_providers_super_admin_read
  ON public.school_notification_providers
  FOR SELECT TO authenticated
  USING (public.is_super_admin());
COMMIT;
