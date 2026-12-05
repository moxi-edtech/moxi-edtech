-- Read-only structural fingerprints; no application rows or secret values.
WITH scoped AS (
 SELECT oid,nspname,nspowner,nspacl FROM pg_namespace
 WHERE nspname IN ('public','cc_security','financeiro','internal','klasse_auth_security','klasse_connect_private','klasse_presence_private','klasse_private','provas_private','auth','storage','realtime')
), rel AS (
 SELECT c.*,s.nspname FROM pg_class c JOIN scoped s ON s.oid=c.relnamespace
 WHERE c.relkind IN ('r','p','v','m','S','f')
), objects AS (
 SELECT nspname AS schema_name,'schemas' AS kind,nspname AS name,jsonb_build_array(pg_get_userbyid(nspowner),nspacl::text)::text AS definition FROM scoped
 UNION ALL SELECT nspname,'relations',relname,jsonb_build_array(relkind,pg_get_userbyid(relowner),relrowsecurity,relforcerowsecurity,relacl::text,reloptions,relreplident,relpersistence,pg_get_expr(relpartbound,oid))::text FROM rel
 UNION ALL SELECT r.nspname,'columns',r.relname||'.'||a.attname,jsonb_build_array(a.attnum,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,a.attacl::text,pg_get_expr(d.adbin,d.adrelid))::text FROM rel r JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum
 UNION ALL SELECT r.nspname,'constraints',r.relname||'.'||c.conname,jsonb_build_array(pg_get_constraintdef(c.oid,false),c.convalidated,c.condeferrable,c.condeferred)::text FROM rel r JOIN pg_constraint c ON c.conrelid=r.oid
 UNION ALL SELECT r.nspname,'indexes',i.relname,jsonb_build_array(pg_get_indexdef(x.indexrelid,0,false),x.indisvalid,x.indisready)::text FROM rel r JOIN pg_index x ON x.indrelid=r.oid JOIN pg_class i ON i.oid=x.indexrelid
 UNION ALL SELECT r.nspname,'policies',r.relname||'.'||p.polname,jsonb_build_array(p.polcmd,p.polpermissive,ARRAY(SELECT CASE WHEN role_oid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role_oid)::text END FROM unnest(p.polroles) role_oid ORDER BY 1),pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))::text FROM rel r JOIN pg_policy p ON p.polrelid=r.oid
 UNION ALL SELECT r.nspname,'triggers',r.relname||'.'||t.tgname,jsonb_build_array(pg_get_triggerdef(t.oid,false),t.tgenabled)::text FROM rel r JOIN pg_trigger t ON t.tgrelid=r.oid WHERE NOT t.tgisinternal
 UNION ALL SELECT r.nspname,'views',r.relname,pg_get_viewdef(r.oid,false) FROM rel r WHERE r.relkind IN ('v','m')
 UNION ALL SELECT s.nspname,'routines',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',jsonb_build_array(pg_get_functiondef(p.oid),pg_get_userbyid(p.proowner),p.proacl::text,p.prosecdef,p.proconfig)::text FROM pg_proc p JOIN scoped s ON s.oid=p.pronamespace WHERE p.prokind IN ('f','p','w')
 UNION ALL SELECT s.nspname,'enums',t.typname,jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)::text FROM pg_type t JOIN scoped s ON s.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid GROUP BY s.nspname,t.typname
 UNION ALL SELECT s.nspname,'default_acl',pg_get_userbyid(d.defaclrole)||':'||d.defaclobjtype::text,d.defaclacl::text FROM pg_default_acl d JOIN scoped s ON s.oid=d.defaclnamespace
 UNION ALL SELECT n.nspname,'extensions',e.extname,e.extversion FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
 UNION ALL SELECT schemaname,'publication_membership',pubname||':'||tablename,jsonb_build_array(attnames,rowfilter)::text FROM pg_publication_tables WHERE schemaname IN (SELECT nspname FROM scoped)
)
SELECT schema_name,kind,count(*) AS object_count,md5(string_agg(md5(jsonb_build_array(name,definition)::text),'' ORDER BY name,definition)) AS fingerprint
FROM objects GROUP BY schema_name,kind ORDER BY schema_name,kind;
