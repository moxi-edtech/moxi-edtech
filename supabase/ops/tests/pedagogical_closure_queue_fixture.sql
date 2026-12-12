-- Only for disposable PG17: align the minimal fixture with the installed queue baseline.
ALTER TABLE public.periodos_letivos ADD UNIQUE(id);
CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
