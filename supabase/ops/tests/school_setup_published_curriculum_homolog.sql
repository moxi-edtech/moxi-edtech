-- Run after the existing synthetic free-price fixture, inside a rollback transaction.
DO $published$
DECLARE a uuid; y integer; j jsonb; b jsonb; s jsonb; sid uuid;
BEGIN
  SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Alfa';
  SELECT id,ano INTO STRICT sid,y FROM public.anos_letivos WHERE escola_id=a AND ativo;
  j:=klasse_private.school_setup_metrics_core(a,y);
  s:=j->'setup_state'; b:=s->'badges';
  IF (b->>'curriculo_published_ok')::boolean IS DISTINCT FROM true
     OR (b->>'curriculo_draft_ok')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Fixture must have published curricula and no drafts: %',b; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'blockers') x WHERE x->>'code' IN ('NO_CURRICULO_DRAFT','NO_CURRICULO_PUBLISHED'))
     OR s->'next_action'->>'key' IN ('APPLY_PRESET','PUBLISH_CURRICULO') THEN RAISE EXCEPTION 'Published curriculum was falsely rejected: %',s; END IF;
  IF (j->'operational_readiness'->'summary'->>'operational_ok')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Academic publication must not mark the whole school ready'; END IF;
  -- Different school with no curriculum still needs an academic configuration.
  SELECT id INTO STRICT a FROM public.escolas WHERE nome='KLASSE Homologação Beta';
  SELECT ano INTO STRICT y FROM public.anos_letivos WHERE escola_id=a AND ativo;
  j:=klasse_private.school_setup_metrics_core(a,y);
  s:=j->'setup_state'; b:=s->'badges';
  IF (b->>'curriculo_published_ok')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'Missing curriculum incorrectly marked as published'; END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'blockers') x WHERE x->>'code'='NO_CURRICULO_PUBLISHED') THEN RAISE EXCEPTION 'Genuine missing publication hidden'; END IF;
END $published$;
