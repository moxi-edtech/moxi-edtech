-- Decisions about new structure requests are separate from the public intake.
ALTER TABLE public.onboarding_requests
  ADD COLUMN IF NOT EXISTS estrutura_revisao_obrigatoria boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS estrutura_conferida_em timestamptz,
  ADD COLUMN IF NOT EXISTS estrutura_conferida_por uuid;

CREATE FUNCTION public.guard_onboarding_structure_review()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.estrutura_revisao_obrigatoria := NEW.status IN ('pendente', 'em_configuracao');
    NEW.estrutura_conferida_em := NULL;
    NEW.estrutura_conferida_por := NULL;
    RETURN NEW;
  END IF;

  -- Old requests retain their workflow; this flag cannot be cleared to skip review.
  NEW.estrutura_revisao_obrigatoria := OLD.estrutura_revisao_obrigatoria;
  NEW.estrutura_conferida_por := OLD.estrutura_conferida_por;
  IF OLD.ano_letivo IS DISTINCT FROM NEW.ano_letivo
    OR OLD.classes::jsonb IS DISTINCT FROM NEW.classes::jsonb
    OR OLD.turnos::jsonb IS DISTINCT FROM NEW.turnos::jsonb
    OR OLD.curso_personalizado IS DISTINCT FROM NEW.curso_personalizado
    OR OLD.cursos_curriculares IS DISTINCT FROM NEW.cursos_curriculares
    OR OLD.curriculum_preset IS DISTINCT FROM NEW.curriculum_preset THEN
    NEW.estrutura_conferida_em := NULL;
    NEW.estrutura_conferida_por := NULL;
  ELSIF NEW.estrutura_conferida_em IS DISTINCT FROM OLD.estrutura_conferida_em THEN
    IF NEW.estrutura_conferida_em IS NULL OR NOT NEW.estrutura_revisao_obrigatoria
      OR OLD.status NOT IN ('pendente', 'em_configuracao')
      OR auth.uid() IS NULL OR public.check_super_admin_role() IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Não podes confirmar a estrutura deste pedido.' USING ERRCODE = '42501';
    END IF;
    NEW.estrutura_conferida_em := clock_timestamp();
    NEW.estrutura_conferida_por := auth.uid();
  END IF;

  IF NEW.estrutura_revisao_obrigatoria AND NEW.status = 'activo' AND OLD.status IS DISTINCT FROM 'activo'
    AND (OLD.estrutura_conferida_em IS NULL OR NEW.estrutura_conferida_em IS NULL) THEN
    RAISE EXCEPTION 'Confirma a estrutura antes de preparar a escola.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_onboarding_structure_review() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_onboarding_structure_review
  BEFORE INSERT OR UPDATE ON public.onboarding_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_onboarding_structure_review();
