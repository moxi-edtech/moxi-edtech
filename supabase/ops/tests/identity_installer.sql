-- Model the non-superuser CREATEROLE installer used by Supabase. Creation
-- already supplies ADMIN through its grantor; never grant ADMIN back to it.
CREATE ROLE identity_test_installer NOLOGIN CREATEROLE;
SET ROLE identity_test_installer;
CREATE ROLE identity_test_executor NOLOGIN NOBYPASSRLS;
DO $$ BEGIN
 EXECUTE format('GRANT identity_test_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
 IF NOT pg_has_role(current_user,'identity_test_executor','SET') THEN RAISE EXCEPTION 'installer lacks temporary SET'; END IF;
 EXECUTE format('GRANT identity_test_executor TO %I WITH SET FALSE, INHERIT FALSE',current_user);
 IF pg_has_role(current_user,'identity_test_executor','SET') THEN RAISE EXCEPTION 'installer retained SET'; END IF;
END $$;
RESET ROLE;
SELECT 'PASS non-superuser installer: temporary SET only, no ADMIN grant cycle';
