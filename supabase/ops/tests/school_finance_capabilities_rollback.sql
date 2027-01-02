\set ON_ERROR_STOP on
CREATE TABLE qa.history AS SELECT (SELECT count(*) FROM public.school_operating_profiles) p,(SELECT count(*) FROM public.school_profile_audit_logs) a,(SELECT count(*) FROM public.pagamentos) g;
\ir ../candidates/school_finance_capabilities_v1_rollback.sql
SELECT qa.ok((SELECT bool_and(md5(pg_get_functiondef(d.f::regprocedure))=d.h) FROM qa.defs d),'every function is byte for byte what it was');
SELECT qa.ok(NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname IN ('zz_school_profile_guard','a_school_profile_change')) AND to_regprocedure('public.school_profile_enforced_v1()') IS NULL,'no guard is left');
SELECT qa.ok((SELECT (p,a,g)=((SELECT count(*) FROM public.school_operating_profiles),(SELECT count(*) FROM public.school_profile_audit_logs),(SELECT count(*) FROM public.pagamentos)) FROM qa.history),'profiles, audit and payments are kept');
\ir ../candidates/school_finance_capabilities_v1.sql
SELECT qa.ok(public.school_profile_enforced_v1(),'it can be installed again');
