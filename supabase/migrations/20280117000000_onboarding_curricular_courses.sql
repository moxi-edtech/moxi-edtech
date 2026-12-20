-- A school may request several existing or custom courses. This is review data only.
ALTER TABLE public.onboarding_requests
  ADD COLUMN IF NOT EXISTS cursos_curriculares jsonb;
ALTER TABLE public.onboarding_requests
  ADD CONSTRAINT onboarding_requests_cursos_curriculares_shape
  CHECK (
    cursos_curriculares IS NULL
    OR (
      jsonb_typeof(cursos_curriculares) = 'array'
      AND octet_length(cursos_curriculares::text) <= 163840
    )
  );
