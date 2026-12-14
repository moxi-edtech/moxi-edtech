-- Read-only release inventory: autonomous DP course installation, PR #667.
-- Run against the actual target catalog. No DDL, no data changes.
-- A false readiness field is a release blocker, not permission to bypass RLS.
WITH functions AS (
  SELECT f.signature, p.oid, pg_get_userbyid(p.proowner) AS owner,
         p.prosecdef, md5(btrim(p.prosrc)) AS body_hash, p.proconfig
  FROM (VALUES
    ('public.curriculo_install_orchestrated(uuid,text,uuid,boolean,boolean,jsonb,jsonb,text)'),
    ('public.ensure_k12_course_offering(uuid,uuid,text)'),
    ('public.lock_curriculo_install(uuid,text,uuid)'),
    ('public.klasse_pedagogical_class_definitions_save_v1(uuid,uuid,jsonb)'),
    ('public.klasse_pedagogical_structure_page_v1(uuid,text,uuid,uuid,integer)'),
    ('klasse_private.pedagogical_class_plan_allowed(uuid,integer)')
  ) AS f(signature)
  LEFT JOIN pg_proc p ON p.oid=to_regprocedure(f.signature)
), relations AS (
  SELECT c.relname, c.relrowsecurity,
    has_table_privilege('klasse_curriculum_writer',c.oid,'SELECT') AS can_select,
    has_table_privilege('klasse_curriculum_writer',c.oid,'INSERT') AS table_insert,
    has_table_privilege('klasse_curriculum_writer',c.oid,'UPDATE') AS table_update,
    has_table_privilege('klasse_curriculum_writer',c.oid,'DELETE') AS table_delete,
    has_any_column_privilege('klasse_curriculum_writer',c.oid,'INSERT') AS any_column_insert,
    has_any_column_privilege('klasse_curriculum_writer',c.oid,'UPDATE') AS any_column_update
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN
   ('cursos','classes','curso_curriculos','curso_matriz','disciplinas_catalogo',
    'school_subjects','school_education_offerings','curriculum_preset_calendar_contract',
    'calendario_templates','calendarios_oficiais_anos')
)
SELECT jsonb_build_object(
  'functions',(SELECT jsonb_agg(to_jsonb(f) ORDER BY signature) FROM functions f),
  'relations',(SELECT jsonb_agg(to_jsonb(r) ORDER BY relname) FROM relations r),
  'class_prerequisites_present',(SELECT count(oid)=3 FROM functions WHERE signature LIKE '%pedagogical_class%' OR signature LIKE '%pedagogical_structure%'),
  'installer_uses_restricted_writer',(SELECT coalesce(bool_and(owner='klasse_curriculum_writer'),false) FROM functions WHERE signature LIKE 'public.curriculo_install_orchestrated%' OR signature LIKE 'public.ensure_k12_course_offering%'),
  'writer_is_restricted',(SELECT NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication) FROM pg_roles WHERE rolname='klasse_curriculum_writer')
) AS inventory;
