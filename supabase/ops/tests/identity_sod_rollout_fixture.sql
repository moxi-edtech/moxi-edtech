-- Synthetic copy of the existing canonical relation, not a second production
-- permission source. Dedicated domain fixtures cannot load the whole core.
CREATE SCHEMA klasse_identity;
REVOKE ALL ON SCHEMA klasse_identity FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE klasse_identity.domain_transition(
 school_id uuid NOT NULL REFERENCES public.escolas,
 domain text NOT NULL,
 mode text NOT NULL CHECK((domain='identity_admin' AND mode IN ('legacy','read_only'))
  OR (domain<>'identity_admin' AND mode IN ('legacy','shadow'))),
 PRIMARY KEY(school_id,domain)
);
ALTER TABLE klasse_identity.domain_transition ENABLE ROW LEVEL SECURITY;
