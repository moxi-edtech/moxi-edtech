-- Read-only catalog fingerprint. Strict representation comparison, not restorable DDL.
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SET LOCAL search_path=pg_catalog;
WITH ns AS (
 SELECT oid,nspname,nspowner,nspacl FROM pg_namespace WHERE nspname NOT LIKE 'pg\_%' AND nspname <> 'information_schema'
), rel AS (
 SELECT c.*,n.nspname FROM pg_class c JOIN ns n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','v','m','S','f')
), objects AS (
 SELECT nspname AS schema_name,'schema' AS kind,nspname AS identity,jsonb_build_array(pg_get_userbyid(nspowner),nspacl::text) AS definition FROM ns
 UNION ALL SELECT nspname,'relation',relname,jsonb_build_array(relkind,pg_get_userbyid(relowner),relrowsecurity,relforcerowsecurity,reloptions,relacl::text,relreplident,CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(oid,false) END) FROM rel
 UNION ALL SELECT r.nspname,'column',r.relname||'.'||a.attname,jsonb_build_array(a.attnum,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),a.attacl::text) FROM rel r JOIN pg_attribute a ON a.attrelid=r.oid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT r.nspname,'constraint',r.relname||'.'||c.conname,jsonb_build_array(pg_get_constraintdef(c.oid,false),c.convalidated,c.condeferrable,c.condeferred) FROM rel r JOIN pg_constraint c ON c.conrelid=r.oid
 UNION ALL SELECT r.nspname,'index',i.relname,jsonb_build_array(pg_get_indexdef(x.indexrelid),x.indisvalid,x.indisready) FROM rel r JOIN pg_index x ON x.indrelid=r.oid JOIN pg_class i ON i.oid=x.indexrelid
 UNION ALL SELECT r.nspname,'policy',r.relname||'.'||p.polname,jsonb_build_array(p.polcmd,p.polpermissive,ARRAY(SELECT CASE WHEN x=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x) END FROM unnest(p.polroles) AS x ORDER BY 1),pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) FROM rel r JOIN pg_policy p ON p.polrelid=r.oid
 UNION ALL SELECT r.nspname,'trigger',r.relname||'.'||t.tgname,jsonb_build_array(pg_get_triggerdef(t.oid,false),t.tgenabled) FROM rel r JOIN pg_trigger t ON t.tgrelid=r.oid WHERE NOT t.tgisinternal
 UNION ALL SELECT n.nspname,'routine',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',jsonb_build_array(pg_get_functiondef(p.oid),pg_get_userbyid(p.proowner),p.proacl::text,p.proconfig) FROM pg_proc p JOIN ns n ON n.oid=p.pronamespace WHERE p.prokind IN ('f','p','w')
 UNION ALL SELECT n.nspname,'enum',t.typname,jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_type t JOIN ns n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid GROUP BY n.nspname,t.typname
 UNION ALL SELECT n.nspname,'extension',e.extname,jsonb_build_array(e.extversion,e.extrelocatable) FROM pg_extension e JOIN ns n ON n.oid=e.extnamespace
 UNION ALL SELECT coalesce(n.nspname,'@global'),'default_acl',pg_get_userbyid(a.defaclrole)||':'||a.defaclobjtype::text,jsonb_build_array(a.defaclacl::text) FROM pg_default_acl a LEFT JOIN ns n ON n.oid=a.defaclnamespace WHERE a.defaclnamespace=0 OR n.oid IS NOT NULL
), grouped AS (
 SELECT schema_name,kind,count(*) AS objects,md5(string_agg(md5(jsonb_build_array(identity,definition)::text),'' ORDER BY identity COLLATE "C",definition::text COLLATE "C")) AS fingerprint FROM objects GROUP BY schema_name,kind
)
SELECT jsonb_agg(to_jsonb(grouped) ORDER BY schema_name,kind) AS categories FROM grouped;
ROLLBACK;
