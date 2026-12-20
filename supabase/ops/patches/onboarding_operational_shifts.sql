-- Persist operational shifts in the existing school configuration, not per-user drafts.
-- NULL means not yet configured; historical schools are not silently changed.
BEGIN;
ALTER TABLE public.configuracoes_escola ADD COLUMN IF NOT EXISTS turnos_operacionais jsonb;
ALTER TABLE public.configuracoes_escola ADD CONSTRAINT configuracoes_escola_turnos_operacionais_check
 CHECK (turnos_operacionais IS NULL OR (
  jsonb_typeof(turnos_operacionais) = 'object'
  AND turnos_operacionais ?& ARRAY['Manhã','Tarde','Noite']
  AND turnos_operacionais - ARRAY['Manhã','Tarde','Noite'] = '{}'::jsonb
  AND jsonb_typeof(turnos_operacionais->'Manhã') = 'boolean'
  AND jsonb_typeof(turnos_operacionais->'Tarde') = 'boolean'
  AND jsonb_typeof(turnos_operacionais->'Noite') = 'boolean'
  AND (turnos_operacionais @> '{"Manhã":true}'::jsonb OR turnos_operacionais @> '{"Tarde":true}'::jsonb OR turnos_operacionais @> '{"Noite":true}'::jsonb)
 ));
COMMENT ON COLUMN public.configuracoes_escola.turnos_operacionais IS 'Turnos operacionais explicitamente seleccionados no onboarding; NULL significa não configurado.';
COMMIT;
