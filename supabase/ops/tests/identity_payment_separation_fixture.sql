-- Synthetic manual receiving schema only; matches checked hosted metadata.
ALTER TABLE public.pagamento_intents ADD COLUMN created_by uuid;
-- Existing rows are deliberately left with unknown historical provenance.
UPDATE public.pagamentos SET evidence_url='legacy-proof' WHERE id='00000000-0000-4000-8000-000000000a18';

CREATE FUNCTION public.klasse_auth_session_live() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT auth.uid() IS NOT NULL AND current_setting('fixture.session',true) IS DISTINCT FROM 'revoked' $$;
