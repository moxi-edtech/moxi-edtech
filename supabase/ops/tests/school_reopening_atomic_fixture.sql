ALTER TABLE public.excecoes_pauta ADD COLUMN aprovado_por uuid,ADD COLUMN decidido_em timestamptz,ADD COLUMN decisao_motivo text;
CREATE POLICY request_decision ON public.excecoes_pauta FOR UPDATE TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id());
GRANT UPDATE ON public.excecoes_pauta TO authenticated;
-- Minimal transition stand-in; original institutional guard is independently tested.
CREATE FUNCTION public.validar_transicao_excecao_pauta() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF OLD.status<>'PENDENTE' OR NEW.status<>'APROVADO' OR NEW.aprovado_por<>auth.uid() THEN RAISE EXCEPTION 'invalid transition' USING ERRCODE='42501'; END IF; RETURN NEW; END$$;
CREATE TRIGGER validar_transicao_excecao_pauta BEFORE UPDATE ON public.excecoes_pauta FOR EACH ROW EXECUTE FUNCTION public.validar_transicao_excecao_pauta();
CREATE SCHEMA klasse_presence_private;
CREATE TABLE internal.matricula_curricular_opcoes(escola_id uuid);
CREATE TABLE cc_security.enforced_schools(escola_id uuid);
CREATE TABLE public.escola_turma_polos(escola_id uuid);
CREATE TABLE public.escola_user_polos(escola_id uuid);
CREATE TABLE public.escola_polos(escola_id uuid);
CREATE TABLE klasse_presence_private.institutional_staff_rollout(school_id uuid);
CREATE TABLE klasse_presence_private.school_staff_suspensions(school_id uuid);
CREATE TABLE public.escolas(id uuid);
