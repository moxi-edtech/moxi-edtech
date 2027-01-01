-- Restores the functions exactly as they were and removes the guards. Profiles and their history stay.
-- Stops when a function was changed after the installation: that later change must be reviewed first.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $restore$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM internal.school_finance_v1_previous ORDER BY function_name LOOP
  IF md5(pg_get_functiondef(r.function_name::regprocedure)) IS DISTINCT FROM r.installed_md5 THEN
   RAISE EXCEPTION 'SCHOOL_PROFILE_ROLLBACK_DRIFT: %',r.function_name;
  END IF;
  EXECUTE r.definition;
 END LOOP;
END $restore$;
DROP TRIGGER zz_school_profile_guard ON public.mensalidades;
DROP TRIGGER zz_school_profile_guard ON public.pagamentos;
DROP TRIGGER zz_school_profile_guard ON public.financeiro_lancamentos;
DROP TRIGGER zz_school_profile_guard ON public.pagamento_intents;
DROP TRIGGER zz_school_profile_guard ON public.finance_payment_intents;
DROP TRIGGER zz_school_profile_guard ON public.payment_references;
DROP TRIGGER a_school_profile_change ON public.school_operating_profiles;
DROP FUNCTION public.set_school_operating_profile_v2(uuid,uuid,text,text,boolean,text),public.school_profile_enforced_v1(),public.school_debt_blocks_v1(uuid);
DROP FUNCTION internal.enforce_school_finance_profile_v1(),internal.guard_school_profile_change_v1(),internal.school_payment_operation_v1(public.pagamentos),
 internal.school_enrolment_fee_v1(uuid,numeric),internal.assert_school_finance_v1(uuid,text),internal.school_finance_allows_v1(uuid,text);
ALTER TABLE public.school_operating_profiles DROP CONSTRAINT school_operating_profiles_public_no_tuition;
-- The authorisation column stays: dropping it would lose a decision made by a person.
DROP TABLE internal.school_finance_v1_previous;
COMMIT;
