BEGIN;

-- Historical replay: the canonical table was originally versioned in
-- 20261218090000, after this migration. Bootstrap only when absent,
-- preserving existing tenant configuration and policies on installed schemas.
DO $bootstrap$
BEGIN
  IF to_regclass('public.configuracoes_pedagogicas') IS NULL THEN
    CREATE TABLE public.configuracoes_pedagogicas (
      escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
      negativas_para_reprovar integer NOT NULL DEFAULT 3,
      media_minima_aprovacao numeric NOT NULL DEFAULT 10.0,
      permitir_recurso boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT configuracoes_pedagogicas_negativas_ck CHECK (negativas_para_reprovar >= 0)
    );
    ALTER TABLE public.configuracoes_pedagogicas ENABLE ROW LEVEL SECURITY;
    CREATE POLICY configuracoes_pedagogicas_select
      ON public.configuracoes_pedagogicas
      FOR SELECT
      TO authenticated
      USING (escola_id = public.current_tenant_escola_id());
    REVOKE TRUNCATE ON TABLE public.configuracoes_pedagogicas FROM PUBLIC, anon, authenticated;
  END IF;
END;
$bootstrap$;

ALTER TABLE public.configuracoes_pedagogicas
  ADD COLUMN IF NOT EXISTS permitir_inscricao_condicional boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS permitir_progressao_com_recurso boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.configuracoes_pedagogicas.permitir_inscricao_condicional IS
  'Autoriza o movimento para a etapa seguinte enquanto o aluno mantém disciplinas em recurso.';

COMMENT ON COLUMN public.configuracoes_pedagogicas.permitir_progressao_com_recurso IS
  'Controla se o regime da escola admite progressão com recurso antes da decisão final.';

COMMIT;
