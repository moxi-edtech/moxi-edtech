-- Executable review of the actual versioned catalog, not another authority table.
BEGIN;
WITH expected(code,domain) AS (VALUES
 ('academic.summary','academic'),('curriculum.read','academic'),('curriculum.manage','academic'),('grades.read','academic'),
 ('finance.summary','finance'),('finance.read','finance'),('payments.receive','finance'),('payments.validate','finance'),
 ('enrollments.read','enrollment'),('enrollments.create','enrollment'),
 ('identity.directory_read','identity_admin'),('identity.academic_directory_read','identity_admin')
), delta AS (
 (SELECT * FROM expected EXCEPT SELECT code,domain FROM klasse_identity.capabilities)
 UNION ALL
 (SELECT code,domain FROM klasse_identity.capabilities EXCEPT SELECT * FROM expected)
)
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM delta),'reviewed catalog exact');
WITH expected(role_code,capability) AS (VALUES
 ('director_general','academic.summary'),('director_general','finance.summary'),('director_general','curriculum.read'),('director_general','identity.directory_read'),
 ('director_pedagogical','academic.summary'),('director_pedagogical','curriculum.read'),('director_pedagogical','curriculum.manage'),('director_pedagogical','grades.read'),('director_pedagogical','identity.academic_directory_read'),
 ('finance','finance.read'),('finance','payments.receive'),('secretary','enrollments.read'),('secretary','enrollments.create'),
 ('teacher','grades.read'),('class_director','grades.read')
), delta AS (
 (SELECT * FROM expected EXCEPT SELECT role_code,capability FROM klasse_identity.role_capabilities)
 UNION ALL
 (SELECT role_code,capability FROM klasse_identity.role_capabilities EXCEPT SELECT * FROM expected)
)
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM delta),'reviewed grant matrix exact');
WITH expected(code,scope_kind) AS (VALUES
 ('director_general','school'),('director_pedagogical','school'),('finance','school'),('secretary','school'),('teacher','teaching'),('class_director','class_direction')
), delta AS (
 (SELECT * FROM expected EXCEPT SELECT code,scope_kind FROM klasse_identity.roles)
 UNION ALL
 (SELECT code,scope_kind FROM klasse_identity.roles EXCEPT SELECT * FROM expected)
)
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM delta),'reviewed functional scope exact');
SELECT public.test_assert(NOT EXISTS(SELECT 1 FROM klasse_identity.role_capabilities WHERE capability='payments.validate'),'validation not granted before transactional rollout');
SELECT public.test_assert(NOT has_table_privilege('authenticated','klasse_identity.capabilities','INSERT') AND NOT has_table_privilege('authenticated','klasse_identity.role_capabilities','UPDATE'),'catalog platform owned');
ROLLBACK;
SELECT 'PASS versioned catalog and explicit role capability matrix' AS result;
