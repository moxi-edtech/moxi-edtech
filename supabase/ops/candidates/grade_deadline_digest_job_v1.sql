-- grade_deadline_digest_job_v1 — candidato, NÃO aplicado.
-- Gate por escola (desligado por omissão), opt-in persistido e log de
-- idempotência do job diário de prazos de notas (marcos 7/3/1/expirado).
--
-- CONTRATO EM FALTA (Core): grade_deadline_job_snapshot_v1(p_escola_id uuid)
-- RETURNS jsonb, SECURITY DEFINER, EXECUTE só service_role, devolvendo:
--   { snapshot: SetupGradeLaunchSnapshot,           -- contagens canónicas
--     directores: [{user_id, email}],               -- DG+DP da escola
--     professores: [{professor_id, email}],         -- profile_id da conta
--     pendencias: [{professor_id, turma_nome, disciplina_nome,
--                   notas_em_falta, lancar_url}] }  -- só pautas pendentes
-- A implementação tem de reutilizar o núcleo do leitor canónico
-- school_grade_progress_v1 (extrair a parte sem auth), nunca impersonar um
-- utilizador nem recalcular estados por outra via (segundo diagnóstico).
-- Sem esse contrato e sem este candidato aplicado, a rota do job responde
-- 503 contrato_pendente e nada é enviado.
--
-- Custo/volume: 1 snapshot agregado por escola gated por execução diária;
-- acções só nos 4 marcos/trimestre; 1 e-mail por pessoa/marco (nunca por
-- nota/pauta); log com PK na chave impede duplicados entre execuções.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.grade_deadline_digest_gates (
  escola_id uuid PRIMARY KEY REFERENCES public.escolas(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notificacao_email_preferencias (
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  cadence text NOT NULL DEFAULT 'alerta_prazo'
    CHECK (cadence IN ('diario', 'semanal', 'alerta_prazo')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (escola_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.grade_deadline_dispatch_log (
  idempotency_key text PRIMARY KEY,
  escola_id uuid NOT NULL REFERENCES public.escolas(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('email', 'notificacao_directores')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Só o job (service_role, padrão /api/jobs/*) lê/escreve; sem políticas
-- para authenticated/anon nesta etapa. UI de opt-in é trabalho seguinte
-- com as suas políticas próprias.
ALTER TABLE public.grade_deadline_digest_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificacao_email_preferencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grade_deadline_dispatch_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.grade_deadline_digest_gates,
  public.notificacao_email_preferencias,
  public.grade_deadline_dispatch_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.grade_deadline_digest_gates,
  public.notificacao_email_preferencias,
  public.grade_deadline_dispatch_log TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
