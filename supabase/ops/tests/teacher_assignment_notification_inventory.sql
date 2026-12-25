-- Read-only catalogue inventory for the assignment notification design.
-- Run against a known environment before any writer patch. No user/tenant rows.
WITH expected(signature, kind) AS (
  VALUES
    ('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)', 'mutation'),
    ('public.trocar_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,uuid)', 'mutation'),
    ('public.assign_professor_turmas_disciplina_batch(uuid,uuid,uuid,jsonb)', 'composition'),
    ('public.school_teacher_confirm_proposal_v1(uuid,uuid,uuid,uuid,uuid)', 'composition'),
    ('public.pedagogical_joint_first_assignment_v1(uuid,uuid,uuid,uuid,jsonb)', 'composition'),
    ('public.assign_teacher_regime_atomic(uuid,uuid,text,uuid,uuid[])', 'composition'),
    ('public.replace_teacher_subjects_atomic(uuid,uuid,uuid,text,jsonb)', 'composition'),
    ('public.replace_teacher_titular_atomic(uuid,uuid,uuid,uuid)', 'composition'),
    ('public.notify_teacher_assignment_v1(uuid,uuid,uuid[])', 'superseded_candidate')
)
SELECT
  expected.signature,
  expected.kind,
  p.oid IS NOT NULL AS installed,
  pg_catalog.pg_get_function_result(p.oid) AS result_type,
  p.prosecdef AS security_definer,
  pg_catalog.md5(p.prosrc) AS body_fingerprint,
  strpos(p.prosrc, 'klasse:teacher-assign:') > 0 AS uses_assignment_lock,
  strpos(p.prosrc, 'assign_professor_turma_disciplina_atomic') > 0 AS calls_assign,
  strpos(p.prosrc, 'trocar_professor_turma_disciplina_atomic') > 0 AS calls_swap,
  strpos(p.prosrc, 'public.audit_logs') > 0 AS writes_audit_in_body,
  strpos(p.prosrc, 'public.eventos') > 0 AS writes_event_in_body
FROM expected
LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(expected.signature)
ORDER BY expected.kind, expected.signature;
