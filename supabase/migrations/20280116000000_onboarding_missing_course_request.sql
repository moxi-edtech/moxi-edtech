-- Keep school-specific course requests as intake data, not global curriculum.
ALTER TABLE public.onboarding_requests
  ADD COLUMN IF NOT EXISTS curso_personalizado jsonb;
ALTER TABLE public.onboarding_requests
  ADD CONSTRAINT onboarding_requests_curso_personalizado_shape
  CHECK (
    curso_personalizado IS NULL
    OR (
      jsonb_typeof(curso_personalizado) = 'object'
      AND octet_length(curso_personalizado::text) <= 32768
    )
  );
