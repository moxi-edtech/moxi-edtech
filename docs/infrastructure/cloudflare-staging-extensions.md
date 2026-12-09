# Staging preparation — PostgreSQL and TypeScript

2026-12-05. Staging project hjmcxqchhqrjxdwrootk only. Production wjtifcpxxxotsbmvbgoq was queried for read-only metadata. No cost changes, production DDL, data exports or credential transfers.

## Verified
- Web typecheck: tsc --noEmit, exit 0, after restoring Next's own generated declarations and excluding Cloudflare ambient types from standard Next tsconfig. Previous execution returned 2832 errors. Auth typecheck also exit 0. These are standard Next application typechecks, not proof of Worker runtime compatibility.
- Staging migration `staging_prepare_application_extensions` applied only after checking public schema empty, auth.users empty and storage.objects empty. Installed btree_gin 1.3, btree_gist 1.7, pg_trgm 1.6, unaccent 1.1 in extensions schema. Post-migration query confirmed all four versions.
- Nine installed extensions in staging; eight match production versions. Vault is managed and staging has 0.3.2 vs production 0.3.1; do not downgrade. No cron schema, jobs, school tables, auth users or storage objects. pg_cron 1.6.4 is available but deliberately deferred until scheduler safety review. Do not import cron.job records or Vault secret data.
- Staging-only migration is not a production application migration. No replay of historic migrations authorized.

## Remaining gate
The Mac's .env.db does not identify the KLASSE production project and the active CLI account lists unrelated projects. Never use these credentials. The management connector supports read-only catalog queries and staging DDL but no pg_dump export endpoint was found. Supabase temporary database access requires PostgreSQL platform build >=17.6.1.081; production is 17.6.1.003, so do not upgrade production merely for this migration. Use the correct production session pooler/direct connection locally and separate staging credentials. Do not paste credentials into GitHub, chat, logs or command arguments; use a secure local credential entry mechanism. Run the guarded export script, review the TOC/SQL and grants/managed schema deltas, then restore to staging with explicit target verification. Do not treat extension preparation as application schema parity.

Keep Workers private, Vercel live and existing jobs unchanged. No paid subscriptions approved.
