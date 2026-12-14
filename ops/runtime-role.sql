-- Run once as the migration owner after applying all migrations. Set the password through
-- your secret manager/SQL session, not in this file. Never grant this role to anon.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='supacms_runtime') THEN
  CREATE ROLE supacms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA cms TO supacms_runtime;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA cms TO supacms_runtime;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA cms TO supacms_runtime;
-- Only expiring operational state may be deleted; editorial history is never deleted.
GRANT DELETE ON cms.idempotency,cms.rate_limits,cms.entry_presence TO supacms_runtime;
REVOKE TRUNCATE,REFERENCES,TRIGGER ON ALL TABLES IN SCHEMA cms FROM supacms_runtime;
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='cms' LOOP
  EXECUTE format('DROP POLICY IF EXISTS trusted_runtime ON cms.%I',t.tablename);
  EXECUTE format('CREATE POLICY trusted_runtime ON cms.%I TO supacms_runtime USING (true) WITH CHECK (true)',t.tablename);
 END LOOP;
END $$;
-- Immutable triggers still prevent edits/deletes to revisions, schemas and audit.
-- This service role has CMS data authority; HTTP authentication enforces grants.
-- It has no DDL, owner, bypass-RLS or cross-schema application authority.
