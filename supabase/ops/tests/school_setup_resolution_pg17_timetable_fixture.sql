CREATE TABLE public.profiles(user_id uuid,deleted_at timestamptz,role text);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"role":"authenticated"}'::jsonb $$;
ALTER TABLE public.horario_versoes ADD COLUMN updated_at timestamptz,ADD COLUMN publicado_em timestamptz;
ALTER TABLE public.quadro_horarios ADD COLUMN disciplina_id uuid,ADD COLUMN professor_id uuid,ADD COLUMN sala_id uuid,ADD COLUMN slot_id uuid;
CREATE FUNCTION public.log_horario_event(uuid,uuid,uuid,text,jsonb) RETURNS void LANGUAGE sql AS $$ SELECT $$;
