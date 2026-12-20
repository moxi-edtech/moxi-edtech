-- KLASSE Assist assignment: immutable audit event for handing a pending
-- finding to the responsible role over eventos/notificacoes.
-- Forward-only; no table, policy or data changes.
ALTER TYPE public.evento_tipo ADD VALUE IF NOT EXISTS 'assist.pendencia.atribuida';
