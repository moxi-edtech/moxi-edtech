-- Disposable fixture: canonical CC-003 relation definitions, no production DDL.
ALTER TABLE public.turmas ADD COLUMN ano_letivo integer NOT NULL DEFAULT 2026;
CREATE TABLE public.escola_polos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  codigo text NOT NULL CHECK (codigo ~ '^[a-zA-Z0-9_-]{2,32}$'),
  nome text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 120),
  ativo boolean NOT NULL DEFAULT true,
  UNIQUE (escola_id,id), UNIQUE (escola_id,codigo)
);
CREATE TABLE public.escola_user_polos (
  escola_id uuid NOT NULL,
  user_id uuid NOT NULL,
  polo_id uuid NOT NULL,
  PRIMARY KEY (escola_id,user_id,polo_id),
  FOREIGN KEY (escola_id,user_id) REFERENCES public.escola_users(escola_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (escola_id,polo_id) REFERENCES public.escola_polos(escola_id,id) ON DELETE CASCADE
);
-- A turma can be allocated to exactly one polo in one school and academic year.
-- No implicit membership: no assignment means denial for scoped operators.
CREATE UNIQUE INDEX IF NOT EXISTS ux_cc_turmas_school_id_year
  ON public.turmas(escola_id,id,ano_letivo);
CREATE TABLE public.escola_turma_polos (
  escola_id uuid NOT NULL,
  turma_id uuid NOT NULL,
  ano_letivo integer NOT NULL CHECK (ano_letivo BETWEEN 2000 AND 2200),
  polo_id uuid NOT NULL,
  PRIMARY KEY (escola_id,turma_id,ano_letivo),
  FOREIGN KEY (escola_id,turma_id,ano_letivo)
    REFERENCES public.turmas(escola_id,id,ano_letivo) ON DELETE CASCADE,
  FOREIGN KEY (escola_id,polo_id)
    REFERENCES public.escola_polos(escola_id,id) ON DELETE RESTRICT
);
CREATE INDEX ix_cc_user_polos_scope ON public.escola_user_polos(escola_id,polo_id,user_id);
CREATE INDEX ix_cc_turma_polos_scope ON public.escola_turma_polos(escola_id,polo_id,ano_letivo,turma_id);
