-- Executar num banco descartável com o esquema real e a migração aplicada.
BEGIN;
DO $test$
DECLARE f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.get_outbox_status_summary()'::regprocedure,
    'public.get_recent_cron_runs(integer)'::regprocedure]
  LOOP
    IF has_function_privilege('authenticated', f, 'EXECUTE')
       OR has_function_privilege('anon', f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'Privilégios inesperados para %', f;
    END IF;
  END LOOP;
END
$test$;
SET LOCAL ROLE authenticated;
DO $test$
DECLARE papel text;
BEGIN
  FOREACH papel IN ARRAY ARRAY['authenticated','secretaria','admin_financeiro','professor','aluno','super_admin']
  LOOP
    PERFORM set_config('request.jwt.claims', jsonb_build_object('sub','00000000-0000-4000-8000-000000000001','role','authenticated','user_metadata',jsonb_build_object('role',papel))::text,true);
    BEGIN
      PERFORM public.get_outbox_status_summary();
      RAISE EXCEPTION 'RPC outbox executada por papel não autorizado';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.get_recent_cron_runs(1);
      RAISE EXCEPTION 'RPC cron executada por papel não autorizado';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END
$test$;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT count(*) FROM public.get_outbox_status_summary();
SELECT count(*) FROM public.get_recent_cron_runs(1);
ROLLBACK;
