-- Candidate: install only after engine and full release gates pass.
-- Reuse the existing database scheduler, not a new Vercel cron or external worker.
BEGIN;
SELECT cron.schedule('student-integrity-5m','*/5 * * * *',
  'SELECT internal.process_student_integrity(50);');
COMMIT;
